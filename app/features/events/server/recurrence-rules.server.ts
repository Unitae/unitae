import type { EventKindDays } from '~/features/events/model/event-days'
import {
  type KindRecurrence,
  planKindRule,
  planOccurrenceLinks,
  type RuleTerms,
} from '~/features/events/model/recurrence-rule'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf, endOfDay, startOfDay } from '~/shared/utils/calendar-day'

/** A kind as the job reads it: what its repetition follows until « Répétitions » sets it (7d-2), and its length. */
export interface SyncedKind extends KindRecurrence, EventKindDays {
  id: number
}

/** A repetition in force after syncKindRule, with its mark. */
export type SyncedRule = RuleTerms & { generatedUntil: string | null }

interface SyncContext {
  congregationId: number
  timeZone: string
  /** Today in the congregation's time zone. */
  today: string
}

const RULE_SELECT = {
  id: true,
  weekDay: true,
  startTime: true,
  endTime: true,
  validFrom: true,
  validUntil: true,
  generatedUntil: true,
} as const

/**
 * Keeps a kind's repetition in step with the weekday and hours Réglages still sets on the kind (planKindRule), then links
 * its unlinked events on the repetition's weekday to their occurrence (planOccurrenceLinks). Its first run for a kind is
 * the backfill of spec §7: the repetition starts on the kind's first event and carries its mark, and its past and coming
 * events are linked. Later runs link the events an older worker or a series created meanwhile.
 *
 * Run by the recurring-events job with the kind's row locked, before it plans. Writes no audit entry: it only mirrors a
 * kind whose changes are audited where a person makes them. Returns the repetition in force, null when there is none or
 * when the kind holds several (« Répétitions »' to plan).
 */
export async function syncKindRule(
  db: TransactionClient,
  kind: SyncedKind,
  ctx: SyncContext,
): Promise<SyncedRule | null> {
  const { congregationId } = ctx
  const rules = await db.recurrenceRule.findMany({
    where: { eventKindId: kind.id, congregationId },
    select: RULE_SELECT,
    orderBy: { id: 'asc' },
  })
  const first =
    rules.length === 0
      ? await db.event.findFirst({
          where: { templateId: kind.id, congregationId },
          orderBy: { startDate: 'asc' },
          select: { startDate: true },
        })
      : null
  const change = planKindRule({
    kind,
    rules,
    today: ctx.today,
    firstEventDay: first ? dayOf(first.startDate, ctx.timeZone) : null,
  })

  if (change.create) {
    await db.recurrenceRule.create({ data: { ...change.create, eventKindId: kind.id, congregationId } })
  } else if (change.update) {
    const { id, ...terms } = change.update
    await db.recurrenceRule.update({ where: { id_congregationId: { id, congregationId } }, data: terms })
  } else if (change.end) {
    const { id, validUntil } = change.end
    await db.recurrenceRule.update({ where: { id_congregationId: { id, congregationId } }, data: { validUntil } })
  } else if (change.remove) {
    await db.recurrenceRule.delete({ where: { id_congregationId: { id: change.remove.id, congregationId } } })
  }

  const current = await db.recurrenceRule.findMany({
    where: { eventKindId: kind.id, congregationId, OR: [{ validUntil: null }, { validUntil: { gte: ctx.today } }] },
    select: RULE_SELECT,
  })
  if (current.length !== 1) return null
  const [rule] = current as [SyncedRule]
  await linkOccurrences(db, kind, rule, ctx)
  return rule
}

/** Links the kind's unlinked events within the repetition's validity to their occurrence: one event per occurrence. */
async function linkOccurrences(db: TransactionClient, kind: SyncedKind, rule: SyncedRule, ctx: SyncContext) {
  const { congregationId, timeZone } = ctx
  const [events, held] = await Promise.all([
    db.event.findMany({
      where: {
        templateId: kind.id,
        congregationId,
        recurrenceRuleId: null,
        startDate: {
          gte: startOfDay(rule.validFrom, timeZone),
          ...(rule.validUntil == null ? {} : { lte: endOfDay(rule.validUntil, timeZone) }),
        },
      },
      select: { id: true, startDate: true, endDate: true, allDay: true },
    }),
    db.event.findMany({
      where: { recurrenceRuleId: rule.id, congregationId },
      select: { occurrenceDay: true },
    }),
  ])
  const links = planOccurrenceLinks({
    events,
    rule,
    kind,
    timeZone,
    held: new Set(held.flatMap(event => (event.occurrenceDay == null ? [] : [event.occurrenceDay]))),
  })
  for (const link of links) {
    // Still unlinked: never takes an event another writer linked meanwhile.
    await db.event.updateMany({
      where: { id: link.id, congregationId, recurrenceRuleId: null },
      data: { recurrenceRuleId: rule.id, occurrenceDay: link.occurrenceDay, changedOnce: link.changedOnce },
    })
  }
}
