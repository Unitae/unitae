import { addDays, daysBetween, isCalendarDay, mondayOf } from '~/shared/utils/calendar-day'

/**
 * « À tour de rôle »: a value a repetition copies onto its events (a duty's holder, an answer) that turns through a list,
 * one turn per calendar week (Monday-based), week k taking turn k mod n, counted from `from` (« Premier tour le »).
 *
 * An absent holder at the creation of an event swaps the week with the next turn: `swaps` records, by the Monday of each
 * changed week, the turn index that week holds instead of its own. Records are written once (absenceSwap) and never
 * re-evaluated, so re-running the job, or deleting and recreating an event, changes nothing.
 *
 * A turn left empty (its value gone) stays a `null` at its position: the list is never compacted.
 */
export interface Rotation<T> {
  turns: (T | null)[]
  /** The day the first turn is taken: the Monday of its week takes turn 0. */
  from: string
  /** Monday of a changed week → the turn index it holds. */
  swaps: Record<string, number>
}

/** A value a repetition holds for its events: one value (« Toujours ») or a rotation (« À tour de rôle »). */
export type RuleEntry<T> = T | Rotation<T>

/** The stored form of a rotation: its turns as stored, its first day and its swap records (none when there are none). */
export interface StoredRotation<S> {
  turns: (S | null)[]
  from: string
  swaps?: Record<string, number>
}

export function isRotation<T>(entry: RuleEntry<T>): entry is Rotation<T> {
  return typeof entry === 'object' && entry !== null && 'turns' in entry
}

/** The weeks from the first one: 0 for its week, negative before it. Calendar weeks, whatever the day and the hour. */
export function weekIndex(day: string, from: string): number {
  return Math.round(daysBetween(mondayOf(from), mondayOf(day)) / 7)
}

/** The turn a week takes from the list alone (its swap record aside): week k takes k mod n. Null for an empty list. */
export function turnIndex<T>(rotation: Pick<Rotation<T>, 'turns' | 'from'>, day: string): number | null {
  const n = rotation.turns.length
  if (n === 0) return null
  return ((weekIndex(day, rotation.from) % n) + n) % n
}

/** The turn of the week holding `day`, its swap record first; null when that turn is empty. */
export function turnAt<T>(rotation: Rotation<T>, day: string): T | null {
  const index = rotation.swaps[mondayOf(day)] ?? turnIndex(rotation, day)
  if (index == null) return null
  return rotation.turns[index] ?? null
}

/** The value a stored entry holds on a day: a rotation's turn, or the one value. Null for nobody. */
export function valueOn<T>(entry: RuleEntry<T> | undefined, day: string): T | null {
  if (entry === undefined) return null
  return isRotation(entry) ? turnAt(entry, day) : entry
}

/**
 * Whether a week's holder, absent that day, swaps with the next turn (the absent one takes the next turn of that person,
 * the next one holds this week). Null when nothing changes: a single turn, a week already carrying a record, the holder
 * not a person or not absent, the next turn empty, not a person or absent too, or the week after already carrying a
 * record. Otherwise the rotation with both records. Nothing else moves.
 */
export function absenceSwap<T>(
  rotation: Rotation<T>,
  day: string,
  absentOn: (turn: T) => boolean,
  isPerson: (turn: T) => boolean,
): Rotation<T> | null {
  const n = rotation.turns.length
  if (n < 2) return null
  const week = mondayOf(day)
  if (week in rotation.swaps) return null
  const index = turnIndex(rotation, day)
  if (index == null) return null
  const turn = rotation.turns[index]
  if (turn == null || !isPerson(turn) || !absentOn(turn)) return null
  const next = (index + 1) % n
  const nextTurn = rotation.turns[next]
  if (nextTurn == null || !isPerson(nextTurn) || absentOn(nextTurn)) return null
  const following = addDays(week, 7)
  if (following in rotation.swaps) return null
  return { ...rotation, swaps: { ...rotation.swaps, [week]: next, [following]: index } }
}

/**
 * The list « Décaler d’un cran » gives another task: the same turns, one place down, the last turn first (the Grille
 * board: the second point's first week is the first point's last turn).
 */
export function shiftOneTurn<T>(list: T[]): T[] {
  if (list.length <= 1) return [...list]
  return [list[list.length - 1], ...list.slice(0, list.length - 1)]
}

/** Whether two rotations turn through the same list from the same first week: their swap records then still hold. */
export function sameTurns<T>(
  a: Pick<Rotation<T>, 'turns' | 'from'>,
  b: Pick<Rotation<T>, 'turns' | 'from'>,
  same: (x: T, y: T) => boolean,
): boolean {
  if (a.from !== b.from || a.turns.length !== b.turns.length) return false
  return a.turns.every((turn, index) => {
    const other = b.turns[index]
    if (turn == null || other == null) return turn == null && other == null
    return same(turn, other)
  })
}

/** The stored form of a rotation: each turn stored by `storeTurn`, an empty turn kept as null. */
export function storeRotation<T, S>(rotation: Rotation<T>, storeTurn: (turn: T) => S): StoredRotation<S> {
  const stored: StoredRotation<S> = {
    turns: rotation.turns.map(turn => (turn == null ? null : storeTurn(turn))),
    from: rotation.from,
  }
  return Object.keys(rotation.swaps).length > 0 ? { ...stored, swaps: { ...rotation.swaps } } : stored
}

/**
 * A stored rotation read back, defensively: null (the entry dropped) when it is not a list or its first day is not a
 * day. A turn that cannot be read stays at its position as an empty turn; a swap record that is not a Monday of a day
 * and a turn of the list is left out.
 */
export function readRotation<T>(stored: unknown, readTurn: (stored: unknown) => T | null): Rotation<T> | null {
  if (stored == null || typeof stored !== 'object' || Array.isArray(stored)) return null
  const { turns, from, swaps } = stored as { turns?: unknown; from?: unknown; swaps?: unknown }
  if (!Array.isArray(turns) || !isCalendarDay(from as string)) return null
  const read = turns.map(raw => (raw == null ? null : readTurn(raw)))
  const n = read.length
  const kept: Record<string, number> = {}
  if (swaps != null && typeof swaps === 'object' && !Array.isArray(swaps)) {
    for (const [week, index] of Object.entries(swaps)) {
      if (!isCalendarDay(week) || mondayOf(week) !== week) continue
      if (typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < n) kept[week] = index
    }
  }
  return { turns: read, from: from as string, swaps: kept }
}
