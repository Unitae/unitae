import type { EventKindDays } from '~/features/events/model/event-days'
import {
  inForce,
  type KindRecurrence,
  planKindRule,
  planOccurrenceLinks,
  type RuleTerms,
  unreadableKind,
} from '~/features/events/model/recurrence-rule'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { dayOf, endOfDay, startOfDay } from '~/shared/utils/calendar-day'

const logger = createLogger('recurrence-rules')

/** A kind as the job reads it: what its repetition follows while it carries a weekday and hours, and its length. */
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
 * the backfill of spec §7: the repetition starts on the kind's earliest past event and carries its mark, and its past
 * and coming events are linked. Later runs link any unlinked event of the kind on its weekday: an older worker's, a
 * series', one made by hand. A repetition that ends lets go of its events after its last day, and one that goes lets go
 * of all of them, so a later repetition can take them.
 *
 * Run by the recurring-events job and after a restore, with the kind's row locked. A kind it cannot read (unreadableKind)
 * is skipped and named, never failing the congregation's other kinds. Writes no audit entry: it only mirrors a kind whose
 * changes are audited where a person makes them. Returns the repetition in force, null when there is none, when the kind
 * cannot be read, or when it holds several (logged: none of them is planned).
 */
export async function syncKindRule(
  db: TransactionClient,
  kind: SyncedKind,
  ctx: SyncContext,
): Promise<SyncedRule | null> {
  const { congregationId } = ctx
  const unreadable = unreadableKind(kind)
  if (unreadable != null) {
    logger.error('Recurring kind skipped: its weekday or hours cannot be read', {
      congregationId,
      kindId: kind.id,
      reason: unreadable,
      weekDay: kind.weekDay,
      startTime: kind.startTime,
      endTime: kind.endTime,
    })
    return null
  }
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

  switch (change?.kind) {
    case 'create':
      await db.recurrenceRule.create({ data: { ...change.rule, eventKindId: kind.id, congregationId } })
      break
    case 'update': {
      const { id, ...terms } = change.rule
      await db.recurrenceRule.update({ where: { id_congregationId: { id, congregationId } }, data: terms })
      break
    }
    case 'end':
      await letGo(db, change.id, { after: change.validUntil }, congregationId)
      await db.recurrenceRule.update({
        where: { id_congregationId: { id: change.id, congregationId } },
        data: { validUntil: change.validUntil },
      })
      break
    case 'remove':
      await letGo(db, change.id, { after: null }, congregationId)
      await db.recurrenceRule.delete({ where: { id_congregationId: { id: change.id, congregationId } } })
      break
    case undefined:
      break
  }

  const current = (
    await db.recurrenceRule.findMany({ where: { eventKindId: kind.id, congregationId }, select: RULE_SELECT })
  ).filter(rule => inForce(rule, ctx.today))
  if (current.length > 1) {
    logger.error('Recurring kind skipped: it holds several repetitions in force', {
      congregationId,
      kindId: kind.id,
      ruleIds: current.map(rule => rule.id),
    })
  }
  if (current.length !== 1) return null
  const [rule] = current as [SyncedRule]
  await linkOccurrences(db, kind, rule, ctx)
  return rule
}

/**
 * Unlinks a repetition's events after its last day (every one when `after` is null), as unlinked events: no occurrence,
 * not changed on their own, so a later repetition of the kind can link them.
 */
async function letGo(
  db: TransactionClient,
  ruleId: number,
  { after }: { after: string | null },
  congregationId: number,
) {
  await db.event.updateMany({
    where: { recurrenceRuleId: ruleId, congregationId, ...(after == null ? {} : { occurrenceDay: { gt: after } }) },
    data: { recurrenceRuleId: null, occurrenceDay: null, changedOnce: false },
  })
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
