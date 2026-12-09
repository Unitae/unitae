import { dayInSameWeek } from '~/features/events/model/empty-meetings'
import { eventDatesOf } from '~/features/events/model/event-days'
import { addDays, dayOf } from '~/shared/utils/calendar-day'

// Changing a repetition from a date (« À partir du »): what each of its coming events does. One plan for
// the list beside the form and for the save, so the list says what the save will do.

/** When a repetition's events take place: its weekday (0 = Sunday) and hours, the hours unread on whole days. */
export interface RepetitionTerms {
  weekDay: number
  startTime: string
  endTime: string
}

/**
 * What a coming event is to its repetition: as the job made it (untouched), prepared by someone, changed on its
 * own, or with attendance counts.
 */
export type EventState = 'untouched' | 'prepared' | 'own' | 'counted'

interface EventDates {
  startDate: Date
  endDate: Date
  allDay: boolean
}

export interface ComingEvent extends EventDates {
  id: number
  /** The day of its repetition it stands for. */
  occurrenceDay: string
  state: EventState
}

/**
 * What an event does: it follows the change, or stays — prepared and not asked to move (or with no room on its new day),
 * changed on its own, counted, already begun, its new time already past or its new day after its repetition's end — or
 * is dropped, its new day already having its event. A prepared event that does not move follows without asking: what it
 * holds of its own it keeps.
 */
export type ChangeOutcome = 'follows' | 'left' | 'own' | 'counted' | 'past' | 'late' | 'end' | 'dropped'

export interface PlannedEvent extends EventDates {
  id: number
  outcome: ChangeOutcome
  /** Its day or hours change. */
  moves: boolean
  /**
   * What it stands for afterwards: `day` of the repetition in force after the change (`next`), so the job makes no other
   * event that week; what it stood for (`same`); or nothing, an event of its own (`none`).
   */
  link: 'next' | 'same' | 'none'
  day: string
}

/** What an event is to its repetition, from what it holds: counted (attendance), changed on its own, untouched, or prepared. */
export function eventStateOf(event: { counted: boolean; changedOnce: boolean; untouched: boolean }): EventState {
  if (event.counted) return 'counted'
  if (event.changedOnce) return 'own'
  return event.untouched ? 'untouched' : 'prepared'
}

/**
 * Where a change asked for from `from` starts, and whether the repetition itself changes: it does from its first day or
 * before, and otherwise ends the day before while another takes over. One event a week: in a week where only one of the
 * old and the new weekday is still to come on that date, the old one keeps its event and the change starts the Monday
 * after, so no week is skipped, none has two, and nothing moves before the date.
 */
export function changeStart(
  rule: { weekDay: number; validFrom: string },
  from: string,
  newWeekDay: number,
): { from: string; inPlace: boolean } {
  const asked = from < rule.validFrom ? rule.validFrom : from
  const old = dayInSameWeek(asked, rule.weekDay)
  const toCome = dayInSameWeek(asked, newWeekDay) >= asked
  const keepsItsEvent = old >= asked ? !toCome : toCome && old >= rule.validFrom
  const start = keepsItsEvent ? addDays(dayInSameWeek(asked, 0), 1) : asked
  return { from: start, inPlace: start <= rule.validFrom }
}

/**
 * The Sunday of the last week a repetition made an event of, up to its mark: the mark of the repetition that takes over.
 * The mark is a day and events go by week, so kept as it is it would leave out a week the old weekday had yet to make,
 * or bring back one deleted by hand.
 */
export function weeksDone(mark: string | null, weekDay: number): string | null {
  if (mark == null) return null
  // The rule's weekday in the mark's week, a week back when that day is still to come.
  const inWeek = dayInSameWeek(mark, weekDay)
  const last = inWeek > mark ? addDays(inWeek, -7) : inWeek
  return dayInSameWeek(last, 0)
}

/**
 * What each of a repetition's events from the change on does, in the order given. One that stays stands for its week's
 * day of the repetition in force after the change, like any event changed on its own: the job makes no second one
 * there, and « revenir à … » leads to it. One with counts, or begun, keeps standing for its own day.
 */
export function planRepetitionChange(input: {
  /** Its events standing for a day from the change on. */
  events: ComingEvent[]
  /** The kind's events no repetition holds: one at the new exact hours is the repetition's. */
  taken: EventDates[]
  kind: { wholeDays: boolean; durationDays: number }
  after: RepetitionTerms
  /** The last day of the repetition in force after the change; null when open-ended. */
  end: string | null
  /** « Déplacer aussi les N évènements préparés ». */
  movePrepared: boolean
  timeZone: string
  now: Date
}): PlannedEvent[] {
  const { timeZone } = input
  const asked = input.events.map(event => askedOf(event, input))
  const { held, standing } = daysTaken(asked, timeZone)
  return asked.map(({ event, day, dates, moves, keepsLink, stays }) => {
    const still = (outcome: ChangeOutcome, link: PlannedEvent['link']): PlannedEvent => {
      const { id, startDate, endDate, allDay } = event
      const stands = link === 'next' ? day : event.occurrenceDay
      return { id, outcome, link, day: stands, moves: false, startDate, endDate, allDay }
    }
    if (stays != null) return still(stays, keepsLink ? 'same' : standing.has(event.id) ? 'next' : 'none')
    const doubled = moves
      ? held.has(day) || input.taken.some(other => sameDates(other, dates))
      : !standing.has(event.id)
    if (doubled) return still(event.state === 'prepared' ? 'left' : 'dropped', 'none')
    held.add(day)
    return { id: event.id, outcome: 'follows', link: 'next', day, moves, ...dates }
  })
}

interface AskedEvent {
  event: ComingEvent
  /** Its week's day of the repetition after the change, and its dates there. */
  day: string
  dates: EventDates
  moves: boolean
  /** Begun, counted (nothing ever offers to move it), or with no day there before its end: it stands for what it stood. */
  keepsLink: boolean
  /** Why it stays, whatever the days; null when it follows if there is room. */
  stays: ChangeOutcome | null
}

function askedOf(event: ComingEvent, input: Parameters<typeof planRepetitionChange>[0]): AskedEvent {
  const { now, end } = input
  const day = dayInSameWeek(event.occurrenceDay, input.after.weekDay)
  const dates = eventDatesOf({ ...input.kind, ...input.after }, day, input.timeZone)
  const moves = !sameDates(event, dates)
  const begun = event.startDate < now
  const ends = end != null && day > end
  let stays: ChangeOutcome | null = null
  if (event.state === 'counted' || event.state === 'own') stays = event.state
  else if (begun) stays = 'past'
  else if (ends) stays = 'end'
  else if (dates.startDate < now) stays = 'late'
  else if (event.state === 'prepared' && moves && !input.movePrepared) stays = 'left'
  return { event, day, dates, moves, keepsLink: begun || ends || event.state === 'counted', stays }
}

/** The days taken by the events that stay or don't move: those they stand for, and those they sit on, as the job counts. */
function daysTaken(asked: AskedEvent[], timeZone: string): { held: Set<string>; standing: Set<number> } {
  const held = new Set<string>()
  const stood = new Set<string>()
  const standing = new Set<number>()
  for (const { event, day, moves, keepsLink, stays } of asked) {
    if (stays == null && moves) continue
    held.add(dayOf(event.startDate, timeZone))
    const stands = keepsLink ? event.occurrenceDay : day
    if (!keepsLink && !stood.has(stands)) standing.add(event.id)
    stood.add(stands)
    held.add(stands)
  }
  return { held, standing }
}

function sameDates(a: EventDates, b: EventDates): boolean {
  return (
    a.startDate.getTime() === b.startDate.getTime() &&
    a.endDate.getTime() === b.endDate.getTime() &&
    a.allDay === b.allDay
  )
}
