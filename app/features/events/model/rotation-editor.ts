import { turnAt } from '~/features/events/model/rule-rotation'
import { addDays, mondayOf } from '~/shared/utils/calendar-day'

/**
 * A turn of a list as the editor holds it. A `blank` turn is an unfilled draft (a new list, « Ajouter un tour »): it
 * shows an empty picker and no warning. A `removed` turn holds a stored value no longer there (a group dissolved, a
 * person who left, a value no longer allowed): it is flagged « Valeur manquante » and posted as stored until a choice
 * is made. A `value` turn holds a value still there.
 */
export type DraftTurn<T> = { kind: 'blank' } | { kind: 'value'; value: T } | { kind: 'removed'; stored: T }

/** A stored turn as the editor holds it: unset is blank, a value still allowed is a value, anything else is removed. */
export function draftTurnOf<T>(stored: T | null, stillThere: (turn: T) => boolean): DraftTurn<T> {
  if (stored == null) return { kind: 'blank' }
  return stillThere(stored) ? { kind: 'value', value: stored } : { kind: 'removed', stored }
}

/** The value a turn holds; null for a blank turn and for a removed one (its value is gone). */
export function turnValue<T>(turn: DraftTurn<T>): T | null {
  return turn.kind === 'value' ? turn.value : null
}

/** A week of the preview: its Monday, and the turn it takes (null when the list holds no turn at all). */
export interface PreviewWeek<T> {
  day: string
  turn: DraftTurn<T> | null
}

/**
 * The Mondays of the `count` weeks from the week of `today`, each with the turn it takes in the list as the form
 * holds it (no swap record yet). The turn of the week of the first day is the first one.
 */
export function previewWeeks<T>(
  rotation: { turns: DraftTurn<T>[]; from: string },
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

/**
 * A rotation as the form posts it, in a hidden field: its first day and its turns in order. A blank turn posts null; a
 * removed one posts its stored value, so the warning holds until the admin picks one.
 */
export function postedRotation<T>(
  from: string,
  turns: DraftTurn<T>[],
  serialize: (value: T) => unknown = value => value,
): string {
  const posted = turns.map(turn => {
    if (turn.kind === 'blank') return null
    return serialize(turn.kind === 'value' ? turn.value : turn.stored)
  })
  return JSON.stringify({ from, turns: posted })
}
