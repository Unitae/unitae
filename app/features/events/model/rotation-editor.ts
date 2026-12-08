import { type Rotation, turnAt } from '~/features/events/model/rule-rotation'
import { addDays, mondayOf } from '~/shared/utils/calendar-day'

/** A week of the preview: its Monday, and the turn it takes (null when that turn is empty). */
export interface PreviewWeek<T> {
  day: string
  turn: T | null
}

/**
 * The Mondays of the `count` weeks from the week of `today`, each with the turn it takes in the list as the form
 * holds it (no swap record yet). The turn of the week of the first day is the first one.
 */
export function previewWeeks<T>(
  rotation: Pick<Rotation<T>, 'turns' | 'from'>,
  today: string,
  count: number,
): PreviewWeek<T>[] {
  const first = mondayOf(today)
  return Array.from({ length: count }, (_, week) => {
    const day = addDays(first, week * 7)
    return { day, turn: turnAt({ turns: rotation.turns, from: rotation.from, swaps: {} }, day) }
  })
}

/** The list with the turn at `index` moved by `delta` places (-1 up, 1 down); unchanged past either end. */
export function moveTurn<T>(turns: T[], index: number, delta: number): T[] {
  const to = index + delta
  if (to < 0 || to >= turns.length) return [...turns]
  const next = [...turns]
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

/** A rotation as the form posts it, in a hidden field: its first day and its turns in order. */
export function postedRotation<T>(from: string, turns: (T | null)[]): string {
  return JSON.stringify({ from, turns })
}
