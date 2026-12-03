import { endOf } from '~/features/events/model/repetition-end'
import { chainOf, takeOvers } from '~/features/events/model/repetition-take-over'
import type { RepetitionChange, RepetitionGroup, RepetitionRow } from '~/features/events/model/repetitions.type'
import type { TransactionClient } from '~/shared/infra/db.server'

/** Monday first, as the weeks of the programmes list. */
const weekOrder = (weekDay: number) => (weekDay + 6) % 7

interface StoredRule {
  id: number
  eventKindId: number
  weekDay: number
  startTime: string
  endTime: string
  name: string | null
  validFrom: string
  validUntil: string | null
}

/**
 * The « Répétitions » page's list (spec D56, plan 7d-2c): the repetitions of `kinds` (every kind when null), grouped by
 * kind in name order, each kind's from Monday to Sunday then by hour. A repetition taking over from another of its kind
 * the day after it ends (« À partir du », §5.6) shows on that one's row as its change to come, not as a row of its own,
 * while the one it follows is in force (takeOvers says how several on one day pair). An ended repetition is listed only with `includeEnded`. Each row counts its
 * events from `today` on, and those changed on their own (D21). A kind without a repetition is not listed.
 */
export async function listRepetitions(
  db: TransactionClient,
  options: { congregationId: number; today: string; kinds: number[] | null; includeEnded: boolean },
): Promise<RepetitionGroup[]> {
  const { congregationId, today, kinds } = options
  if (kinds != null && kinds.length === 0) return []
  const rules: StoredRule[] = await db.recurrenceRule.findMany({
    where: { congregationId, ...(kinds == null ? {} : { eventKindId: { in: kinds } }) },
    select: {
      id: true,
      eventKindId: true,
      weekDay: true,
      startTime: true,
      endTime: true,
      name: true,
      validFrom: true,
      validUntil: true,
    },
  })
  if (rules.length === 0) return []

  const counts = await eventCounts(db, congregationId, today, rules)
  const nextOf = takeOvers(rules, today)
  const shownAsChange = new Set([...nextOf.values()].map(change => change.id))
  const byKind = new Map<number, RepetitionRow[]>()
  for (const rule of rules) {
    const ended = rule.validUntil != null && rule.validUntil < today
    if (shownAsChange.has(rule.id) || (ended && !options.includeEnded)) continue
    const count = counts.get(rule.id)
    const next = nextOf.get(rule.id)
    const row: RepetitionRow = {
      id: rule.id,
      weekDay: rule.weekDay,
      startTime: rule.startTime,
      endTime: rule.endTime,
      name: rule.name,
      validFrom: rule.validFrom,
      validUntil: rule.validUntil,
      ended,
      next: next == null ? null : changeOf(next),
      // « Arrêter… » and « Changer la fin… » act on all of it (D78).
      chainEnd: endOf(chainOf(rules, rule.id, today)),
      upcomingEvents: count?.upcoming ?? 0,
      ownEvents: count?.own ?? 0,
    }
    byKind.set(rule.eventKindId, [...(byKind.get(rule.eventKindId) ?? []), row])
  }

  const kindRows = await db.eventTemplate.findMany({
    where: { congregationId, id: { in: [...byKind.keys()] } },
    select: { id: true, name: true, color: true, wholeDays: true, durationDays: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  })
  return kindRows.map(kind => ({
    kind,
    rows: (byKind.get(kind.id) ?? []).sort(
      (a, b) => weekOrder(a.weekDay) - weekOrder(b.weekDay) || a.startTime.localeCompare(b.startTime) || a.id - b.id,
    ),
  }))
}

/** A change to come, as its row shows it. */
function changeOf(next: StoredRule): RepetitionChange {
  const { id, validFrom, weekDay, startTime, endTime, name } = next
  return { id, validFrom, weekDay, startTime, endTime, name }
}

/** Each repetition's events from `today` on, by the day they stand for, and those changed on their own. */
async function eventCounts(db: TransactionClient, congregationId: number, today: string, rules: StoredRule[]) {
  // A repetition holds about two months of events ahead: reading them is cheaper to follow than a grouped count.
  const events = await db.event.findMany({
    where: {
      congregationId,
      recurrenceRuleId: { in: rules.map(rule => rule.id) },
      occurrenceDay: { gte: today },
    },
    select: { recurrenceRuleId: true, changedOnce: true },
  })
  const counts = new Map<number, { upcoming: number; own: number }>()
  for (const event of events) {
    if (event.recurrenceRuleId == null) continue
    const count = counts.get(event.recurrenceRuleId) ?? { upcoming: 0, own: 0 }
    count.upcoming += 1
    if (event.changedOnce) count.own += 1
    counts.set(event.recurrenceRuleId, count)
  }
  return counts
}

/**
 * Whether some repetition of `kinds` (every kind when null) ended before `today`: the page keeps its « terminées » switch
 * while none is in force, so the ended ones stay within reach.
 */
export async function hasEndedRepetitions(
  db: TransactionClient,
  options: { congregationId: number; today: string; kinds: number[] | null },
): Promise<boolean> {
  const { congregationId, today, kinds } = options
  if (kinds != null && kinds.length === 0) return false
  const ended = await db.recurrenceRule.findFirst({
    where: {
      congregationId,
      validUntil: { lt: today },
      ...(kinds == null ? {} : { eventKindId: { in: kinds } }),
    },
    select: { id: true },
  })
  return ended != null
}
