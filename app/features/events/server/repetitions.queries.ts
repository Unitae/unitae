import type { RepetitionChange, RepetitionGroup, RepetitionRow } from '~/features/events/model/repetitions.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { addDays } from '~/shared/utils/calendar-day'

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
    const row: RepetitionRow = {
      id: rule.id,
      weekDay: rule.weekDay,
      startTime: rule.startTime,
      endTime: rule.endTime,
      name: rule.name,
      validFrom: rule.validFrom,
      validUntil: rule.validUntil,
      ended,
      next: nextOf.get(rule.id) ?? null,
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

/**
 * For each repetition in force today, the one of its kind starting the day after it ends: the change to come that a
 * split from a date makes (§5.6). Nothing records which repetition a split came from, so on a day where several of a
 * kind end and several start, each pairs with the one on its weekday, then a last one left on each side pairs; any
 * other stays unpaired and is listed on its own rather than guessed. An ended repetition's successor is listed on its
 * own.
 */
function takeOvers(rules: StoredRule[], today: string): Map<number, RepetitionChange> {
  const sides = new Map<string, { before: StoredRule[]; after: StoredRule[] }>()
  const side = (key: string) => {
    const known = sides.get(key) ?? { before: [], after: [] }
    sides.set(key, known)
    return known
  }
  for (const rule of rules) {
    side(`${rule.eventKindId}:${rule.validFrom}`).after.push(rule)
    if (rule.validUntil == null || rule.validUntil < today || rule.validFrom > today) continue
    side(`${rule.eventKindId}:${addDays(rule.validUntil, 1)}`).before.push(rule)
  }
  const changes = new Map<number, RepetitionChange>()
  for (const { before, after } of sides.values()) {
    for (const [rule, next] of pairAcross(before, after)) {
      changes.set(rule.id, {
        id: next.id,
        validFrom: next.validFrom,
        weekDay: next.weekDay,
        startTime: next.startTime,
        endTime: next.endTime,
        name: next.name,
      })
    }
  }
  return changes
}

/** The repetitions ending before a day paired with those starting on it: by weekday, then a last one on each side. */
function pairAcross(before: StoredRule[], after: StoredRule[]): [StoredRule, StoredRule][] {
  const pairs: [StoredRule, StoredRule][] = []
  const left = [...before]
  const right = [...after]
  const onWeekDay = (list: StoredRule[], weekDay: number) => list.filter(rule => rule.weekDay === weekDay)
  for (const rule of before) {
    const [match, ...others] = onWeekDay(right, rule.weekDay)
    if (match == null || others.length > 0 || onWeekDay(left, rule.weekDay).length !== 1) continue
    pairs.push([rule, match])
    left.splice(left.indexOf(rule), 1)
    right.splice(right.indexOf(match), 1)
  }
  const [lastBefore, ...moreBefore] = left
  const [lastAfter, ...moreAfter] = right
  if (lastBefore != null && lastAfter != null && moreBefore.length === 0 && moreAfter.length === 0) {
    pairs.push([lastBefore, lastAfter])
  }
  return pairs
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
