import { combineLocalDateTime, formatEventDate, formatEventTime } from '~/shared/utils/event-time'

// An event's dates from its kind (spec D14, D59): a moment in the day at the kind's hours, or whole days, from 00:00 on
// its first day to 23:59 on its last, in the congregation's zone. Days are local `YYYY-MM-DD` strings.

/**
 * The most days a kind lasts by default (D14): an event of it may run longer (D59), unless the kind counts in
 * attendance, whose events stay one day (D23). A kind coming back every week lasts 7 at most (MAX_WEEKLY_KIND_DAYS).
 */
export const MAX_KIND_DAYS = 31

/** The most days a kind coming back every week lasts: it fits in its week (user, 2026-11-30). */
export const MAX_WEEKLY_KIND_DAYS = 7

/** What an event's dates are read from: its kind's length and hours. */
export interface EventKindDays {
  wholeDays: boolean
  durationDays: number
  startTime: string
  endTime: string
}

/** A local day moved by whole days. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** The last day of an event of the kind starting on `firstDay`: its first plus the kind's days less one. */
export function lastDayOf(kind: Pick<EventKindDays, 'wholeDays' | 'durationDays'>, firstDay: string): string {
  return kind.wholeDays ? addDays(firstDay, Math.max(1, kind.durationDays) - 1) : firstDay
}

/**
 * The dates of an event of the kind on `day`. Whole days end on `lastDay` when given (a single event may run longer
 * than its kind, D59), never before they start; otherwise on the kind's last day.
 */
export function eventDatesOf(
  kind: EventKindDays,
  day: string,
  timeZone: string,
  lastDay?: string,
): { startDate: Date; endDate: Date; allDay: boolean } {
  if (!kind.wholeDays) {
    return {
      startDate: combineLocalDateTime(day, kind.startTime, timeZone),
      endDate: combineLocalDateTime(day, kind.endTime, timeZone),
      allDay: false,
    }
  }
  const last = lastDay != null && lastDay >= day ? lastDay : lastDay != null ? day : lastDayOf(kind, day)
  return {
    startDate: combineLocalDateTime(day, '00:00', timeZone),
    endDate: combineLocalDateTime(last, '23:59', timeZone),
    allDay: true,
  }
}

/** Whole days as a range, « lun. 30 nov. → dim. 6 déc. », or one day alone when they start and end on it. */
export function formatDays(
  startDate: Date | string,
  endDate: Date | string,
  timeZone: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): string {
  const first = formatEventDate(startDate, timeZone, locale, options)
  const last = formatEventDate(endDate, timeZone, locale, options)
  return first === last ? first : `${first} → ${last}`
}

/** When an event takes place, as its page writes it: its day and hours, or its whole days as a range (D14). */
export function formatEventWhen(
  event: { startDate: Date | string; endDate: Date | string; allDay?: boolean },
  timeZone: string,
  locale: string,
): string[] {
  const long = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const
  if (event.allDay) return [formatDays(event.startDate, event.endDate, timeZone, locale, long)]
  const hours = `${formatEventTime(event.startDate, timeZone, locale)} – ${formatEventTime(event.endDate, timeZone, locale)}`
  return [formatEventDate(event.startDate, timeZone, locale, long), hours]
}
