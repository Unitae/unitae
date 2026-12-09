import { dayAfter } from '~/features/events/model/repetition-change-writes'

/** A repetition as pairing reads it. */
export interface PairedRule {
  id: number
  eventKindId: number
  weekDay: number
  validFrom: string
  validUntil: string | null
}

/**
 * For each repetition in force on `today` (every one when null), the one of its kind starting the day after it ends: the
 * change to come that a split from a date makes. Nothing records which repetition a split came from, so on a day
 * where several of a kind end and several start, each pairs with the one on its weekday, then a last one left on each
 * side pairs; any other stays unpaired rather than guessed.
 */
export function takeOvers<T extends PairedRule>(rules: readonly T[], today: string | null): Map<number, T> {
  const sides = new Map<string, { before: T[]; after: T[] }>()
  const side = (key: string) => {
    const known = sides.get(key) ?? { before: [], after: [] }
    sides.set(key, known)
    return known
  }
  for (const rule of rules) {
    side(`${rule.eventKindId}:${rule.validFrom}`).after.push(rule)
    if (rule.validUntil == null) continue
    if (today != null && (rule.validUntil < today || rule.validFrom > today)) continue
    side(`${rule.eventKindId}:${dayAfter(rule.validUntil)}`).before.push(rule)
  }
  const changes = new Map<number, T>()
  for (const { before, after } of sides.values()) {
    for (const [rule, next] of pairAcross(before, after)) changes.set(rule.id, next)
  }
  return changes
}

/**
 * What a repetition's row stands for: it, and the change to come its row shows. Another that takes over from that change,
 * or from a repetition still to start, is a row of its own (followedOn).
 */
export function chainOf<T extends PairedRule>(rules: readonly T[], id: number, today: string): T[] {
  const rule = rules.find(each => each.id === id)
  if (rule == null) return []
  const next = takeOvers(rules, today).get(id)
  return next == null ? [rule] : [rule, next]
}

/** The day another of the kind takes over from a chain, on a row of its own; null when none does. */
export function followedOn(rules: readonly PairedRule[], chain: readonly PairedRule[]): string | null {
  const last = chain.at(-1)
  return last == null ? null : (takeOvers(rules, null).get(last.id)?.validFrom ?? null)
}

/** The repetitions ending before a day paired with those starting on it: by weekday, then a last one on each side. */
function pairAcross<T extends PairedRule>(before: T[], after: T[]): [T, T][] {
  const pairs: [T, T][] = []
  const left = [...before]
  const right = [...after]
  const onWeekDay = (list: T[], weekDay: number) => list.filter(rule => rule.weekDay === weekDay)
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
