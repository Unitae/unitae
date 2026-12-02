import { dayInSameWeek } from '~/features/events/model/empty-meetings'
import { eventDatesOf } from '~/features/events/model/event-days'
import { addDays } from '~/shared/utils/calendar-day'

// Changing a repetition from a date (« À partir du », spec D57, §5.6): what each of its coming events does. One plan for
// the list beside the form and for the save, so the list says what the save will do.

/** When a repetition's events take place: its weekday (0 = Sunday) and hours, the hours unread on whole days. */
export interface RepetitionTerms {
  weekDay: number
  startTime: string
  endTime: string
}

/**
 * What a coming event is to its repetition: as the job made it (untouched, §5.1a), prepared by someone, changed on its
 * own (D21), or with attendance counts.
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
 * changed on its own, counted, or already past — or is dropped, its new day already having its event. A prepared event
 * that does not move follows without asking: what it holds of its own it keeps.
 */
export type ChangeOutcome = 'follows' | 'left' | 'own' | 'counted' | 'past' | 'dropped'

export interface PlannedEvent extends EventDates {
  id: number
  outcome: ChangeOutcome
  /** The day it stands for afterwards. */
  day: string
  /** Its day or hours change. */
  moves: boolean
}

/**
 * The first day of a change asked for from `from`. In a week where the new weekday falls before the date and the old one
 * has not passed, that week keeps its event and the change starts the day after it (user, 2026-12-02): no week is
 * skipped, and nothing moves before the date.
 */
export function startOfChange(from: string, weekDay: number, newWeekDay: number): string {
  const old = dayInSameWeek(from, weekDay)
  return old >= from && dayInSameWeek(from, newWeekDay) < from ? addDays(old, 1) : from
}

/**
 * Where a change asked for from `from` starts, and whether the repetition itself changes: it does from its first day or
 * before, and otherwise ends the day before while another takes over.
 */
export function changeStart(
  rule: { weekDay: number; validFrom: string },
  from: string,
  newWeekDay: number,
): { from: string; inPlace: boolean } {
  const start = startOfChange(from < rule.validFrom ? rule.validFrom : from, rule.weekDay, newWeekDay)
  return { from: start, inPlace: start <= rule.validFrom }
}

/**
 * The Sunday of the last week a repetition made an event of, up to its mark: the mark of the repetition that takes over.
 * The mark is a day and events go by week, so kept as it is it would leave out a week the old weekday had yet to make,
 * or bring back one deleted by hand.
 */
export function weeksDone(mark: string | null, weekDay: number): string | null {
  if (mark == null) return null
  const markDay = new Date(`${mark}T12:00:00Z`).getUTCDay()
  const last = addDays(mark, -((markDay - weekDay + 7) % 7))
  return dayInSameWeek(last, 0)
}

/** What each of a repetition's events from the change on does, in the order given. */
export function planRepetitionChange(input: {
  /** Its events standing for a day from the change on. */
  events: ComingEvent[]
  /** The kind's events no repetition holds: one at the new exact hours is the repetition's (D75). */
  taken: EventDates[]
  /** The repetition itself changes (changeStart): its events that stay keep the days they stand for. */
  inPlace: boolean
  kind: { wholeDays: boolean; durationDays: number }
  after: RepetitionTerms
  /** « Déplacer aussi les N évènements préparés ». */
  movePrepared: boolean
  timeZone: string
  now: Date
}): PlannedEvent[] {
  const { kind, after, now } = input
  const stays = (event: ComingEvent, outcome: ChangeOutcome): PlannedEvent => {
    const { id, startDate, endDate, allDay } = event
    return { id, outcome, day: event.occurrenceDay, moves: false, startDate, endDate, allDay }
  }
  // Where each would go, and those that stay whatever the days.
  const asked = input.events.map(event => {
    const day = dayInSameWeek(event.occurrenceDay, after.weekDay)
    const dates = eventDatesOf({ ...kind, ...after }, day, input.timeZone)
    const moves = !sameDates(event, dates)
    const stay = (): ChangeOutcome | null => {
      if (event.state === 'counted' || event.state === 'own') return event.state
      if (event.startDate < now || dates.startDate < now) return 'past'
      return event.state === 'prepared' && moves && !input.movePrepared ? 'left' : null
    }
    return { event, day, dates, moves, stays: stay() }
  })
  const held = new Set(
    input.inPlace ? asked.filter(each => each.stays != null).map(each => each.event.occurrenceDay) : [],
  )
  return asked.map(({ event, day, dates, moves, stays: outcome }) => {
    if (outcome != null) return stays(event, outcome)
    const doubled = held.has(day) || input.taken.some(other => sameDates(other, dates))
    if (doubled) return stays(event, event.state === 'prepared' ? 'left' : 'dropped')
    held.add(day)
    return { id: event.id, outcome: 'follows', day, moves, ...dates }
  })
}

function sameDates(a: EventDates, b: EventDates): boolean {
  return (
    a.startDate.getTime() === b.startDate.getTime() &&
    a.endDate.getTime() === b.endDate.getTime() &&
    a.allDay === b.allDay
  )
}
