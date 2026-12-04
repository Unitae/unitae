import type { EventKindDays } from '~/features/events/model/event-days'
import {
  inForce,
  type KindRecurrence,
  planKindRule,
  planOccurrenceLinks,
  type RuleTerms,
  unreadableKind,
  unreadableRule,
} from '~/features/events/model/recurrence-rule'
import { copyAudience } from '~/features/events/server/event-audience.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { dayOf, endOfDay, startOfDay } from '~/shared/utils/calendar-day'

const logger = createLogger('recurrence-rules')

/** A kind as the job reads it: its length; never its own weekday, hours or mark (8a-3a, T9). */
export interface SyncedKind extends Pick<EventKindDays, 'wholeDays' | 'durationDays'> {
  id: number
}

/** A repetition in force after syncKindRule, with its mark and its events' name (the kind's when unset). */
export type SyncedRule = RuleTerms & { generatedUntil: string | null; name: string | null }

/** What a kind's repetitions are after syncKindRule: the ones the job plans, and how many are in force in all. */
export interface SyncedRules {
  /** In force and readable, in id order: each plans its own days. */
  rules: SyncedRule[]
  /** How many are in force, the skipped ones included. 0 when the kind itself is skipped. */
  inForce: number
  /** How many the kind holds, ended ones included: one means the kind's only repetition, which shares its mark. */
  total: number
}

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
  name: true,
} as const

/**
 * Gives a kind restored from an archive with no repetitions its first one, at the archive's weekday and hours
 * (`archived`; planKindRule, the backfill of spec §7: it starts on the kind's earliest past event and carries the
 * archive's mark), then links the kind's unlinked events to their occurrence of each repetition in force
 * (planOccurrenceLinks: only an event at a repetition's exact hours; one at other hours is an event of its own): an older
 * worker's, or one made by hand there. The kind's own weekday, hours and mark are never read (8a-3a, T9): a kind whose
 * repetitions were all removed stays without, and its repetitions are their own (plan 7d-2d).
 *
 * Run by the recurring-events job and after a restore, with the kind's row locked. An archive's kind it cannot read
 * (unreadableKind, asked while it holds one at most) is skipped and named, and so is a repetition whose hours cannot be read
 * (unreadableRule), before anything is linked: neither fails the congregation's other kinds. Writes no audit entry: it
 * only mirrors a kind whose changes are audited where a person makes them.
 */
export async function syncKindRule(
  db: TransactionClient,
  kind: SyncedKind,
  ctx: SyncContext,
  /** What an archive with no repetitions (2.33 or older) said of the kind: its first repetition's day and hours. */
  archived?: KindRecurrence,
): Promise<SyncedRules> {
  const { congregationId } = ctx
  const rules = await db.recurrenceRule.findMany({
    where: { eventKindId: kind.id, congregationId },
    select: RULE_SELECT,
    orderBy: { id: 'asc' },
  })
  // The archive's weekday and hours are read for the backfill alone: once the kind holds a repetition, they are moot.
  const unreadable = rules.length > 0 || archived == null ? null : unreadableKind({ ...archived, ...kind })
  if (unreadable != null && archived != null) {
    logger.error('Recurring kind skipped: its weekday or hours cannot be read', {
      congregationId,
      kindId: kind.id,
      reason: unreadable,
      weekDay: archived.weekDay,
      startTime: archived.startTime,
      endTime: archived.endTime,
    })
    return { rules: [], inForce: 0, total: 0 }
  }
  const first =
    rules.length === 0 && archived != null
      ? await db.event.findFirst({
          where: { templateId: kind.id, congregationId },
          orderBy: { startDate: 'asc' },
          select: { startDate: true },
        })
      : null
  const change =
    archived == null
      ? null
      : planKindRule({
          kind: archived,
          rules,
          today: ctx.today,
          firstEventDay: first ? dayOf(first.startDate, ctx.timeZone) : null,
        })

  if (change != null) {
    const rule = await db.recurrenceRule.create({ data: { ...change.rule, eventKindId: kind.id, congregationId } })
    // For whom its kind's are, by default (D62): its events are made in this same transaction.
    await copyAudience(db, { eventKindId: kind.id }, { recurrenceRuleId: rule.id }, congregationId)
  }

  const held = await db.recurrenceRule.findMany({
    where: { eventKindId: kind.id, congregationId },
    select: RULE_SELECT,
    orderBy: { id: 'asc' },
  })
  const current = held.filter(rule => inForce(rule, ctx.today))
  const readable: SyncedRule[] = []
  for (const rule of current) {
    // One repetition whose hours cannot be read is skipped and named: the kind's others still go, and so does every
    // other kind of the congregation.
    if (unreadableRule(rule, kind)) {
      logger.error('Repetition skipped: its hours are not HH:MM', {
        congregationId,
        kindId: kind.id,
        ruleId: rule.id,
        startTime: rule.startTime,
        endTime: rule.endTime,
      })
      continue
    }
    readable.push(rule)
    // The unlinked events at its exact hours are its occurrences: one at other hours is an event of its own.
    await linkOccurrences(db, kind, rule, ctx)
  }
  return { rules: readable, inForce: current.length, total: held.length }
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
      data: { recurrenceRuleId: rule.id, occurrenceDay: link.occurrenceDay },
    })
  }
}
