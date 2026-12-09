import { dayInSameWeek } from '~/features/events/model/empty-meetings'
import { daysOnWeekday } from '~/features/events/model/programme-dates'
import { type ChangeOutcome, type PlannedEvent, weeksDone } from '~/features/events/model/repetition-change'
import { addDays } from '~/shared/utils/calendar-day'

// Which events a change from a date writes, and how: pure selections over the plan (planRepetitionChange). The writers in
// server/change-repetition-writes.server.ts apply them; nothing here reads or writes.

/** Why an event that stays is changed on its own from then on: nothing of it follows its repetition any more. */
export const STAYS_OWN: ReadonlySet<ChangeOutcome> = new Set<ChangeOutcome>(['left', 'late', 'end'])

/** The events each write of a change touches, in the order the writes run. */
export interface EventWrites {
  /** Deleted: dropped, its new day already has its event. */
  drop: number[]
  /** Let go of first, all at once: the day one leaves may be the one another takes (the unique index). */
  loose: number[]
  /** Marked changed on its own: an event that stays and still stands for a day. */
  own: number[]
  /** Standing for a day of the repetition in force after the change: moved to it, and given its dates when it follows. */
  relink: PlannedEvent[]
}

export function eventWrites(planned: PlannedEvent[]): EventWrites {
  const idsOf = (is: (event: PlannedEvent) => boolean) => planned.filter(is).map(event => event.id)
  return {
    drop: idsOf(event => event.outcome === 'dropped'),
    loose: idsOf(event => event.outcome !== 'dropped' && event.link !== 'same'),
    own: idsOf(event => STAYS_OWN.has(event.outcome) && event.link !== 'none'),
    relink: planned.filter(event => event.link === 'next'),
  }
}

/** The events that take the repetition's new name and format: those still holding its old ones, the others keep their own. */
export function valueHolders(
  events: { id: number; name: string; format: string | null }[],
  old: { name: string; format: string | null },
): { renamed: Set<number>; formatted: Set<number> } {
  return {
    renamed: new Set(events.filter(event => event.name === old.name).map(event => event.id)),
    formatted: new Set(events.filter(event => event.format === old.format).map(event => event.id)),
  }
}

/** What the change reports: the events that moved, those left to stand on their own, and those dropped. */
export function changeCounts(planned: PlannedEvent[]): { moved: number; left: number; dropped: number } {
  return {
    moved: planned.filter(event => event.outcome === 'follows' && event.moves).length,
    left: planned.filter(event => STAYS_OWN.has(event.outcome)).length,
    dropped: planned.filter(event => event.outcome === 'dropped').length,
  }
}

/**
 * The mark (generatedUntil) of the repetition that takes over. A mark before the old repetition's first day is of nothing it
 * made, so it is kept; otherwise it is the Sunday of the last week the old weekday made an event of.
 */
export function markAfterChange(made: string | null, old: { weekDay: number; validFrom: string }): string | null {
  return made != null && made < old.validFrom ? made : weeksDone(made, old.weekDay)
}

/**
 * The day before a repetition starts: where the repetition it follows ends, and the mark of one that starts without
 * anything made before its first day. The inverse of dayAfter.
 */
export function dayBefore(day: string): string {
  return addDays(day, -1)
}

/** The day after a repetition ends: where the repetition that takes over starts. The inverse of dayBefore. */
export function dayAfter(day: string): string {
  return addDays(day, 1)
}

/**
 * The days of the repetition's weekday from `first` to its last, as the job would have made them, that have no event in
 * their week: deleted on purpose, and never coming back. `weeks` are the Sundays of the weeks that have one.
 */
export function deletedDays(
  rule: { weekDay: number; validFrom: string; validUntil: string | null; generatedUntil: string | null },
  from: string,
  weeks: ReadonlySet<string>,
): string[] {
  const made = rule.generatedUntil
  const first = from < rule.validFrom ? rule.validFrom : from
  const last = made == null ? null : rule.validUntil != null && rule.validUntil < made ? rule.validUntil : made
  if (last == null) return []
  return daysOnWeekday(rule.weekDay, first, last).filter(day => !weeks.has(dayInSameWeek(day, 0)))
}
