import { formatEventDate } from '~/shared/utils/event-time'

// How the « Agenda hebdomadaire » writes its days: « mer. 23 déc. », « 3 janv. 2027 », « mercredi 23 décembre ». A local
// day is a calendar date with no zone of its own, so it is formatted at noon UTC, whatever the zone it is read in.

export interface WeekDateLabels {
  /** « mer. 23 déc. » */
  short(day: string): string
  /** « 3 janv. » in the current year, « 3 janv. 2027» otherwise. */
  startsOn(day: string): string
  /** « mercredi 23 décembre » */
  long(day: string): string
}

export function weekDateLabels(today: string, locale: string): WeekDateLabels {
  const year = today.slice(0, 4)
  const at = (day: string) => new Date(`${day}T12:00:00Z`)
  const format = (day: string, options: Intl.DateTimeFormatOptions) => formatEventDate(at(day), 'UTC', locale, options)
  return {
    short: day => format(day, { weekday: 'short', day: 'numeric', month: 'short' }),
    startsOn: day =>
      format(day, { day: 'numeric', month: 'short', ...(day.slice(0, 4) === year ? {} : { year: 'numeric' }) }),
    long: day => format(day, { weekday: 'long', day: 'numeric', month: 'long' }),
  }
}

/** A weekday as a row label starts it, sentence case: « Mercredi ». In a sentence, the name stays as weekdayLabel gives it. */
export function weekdayHeading(weekDay: number, locale: string): string {
  const name = weekdayLabel(weekDay, locale)
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
}

/** The name of a weekday (0 = Sunday), as the locale writes it: « mercredi ». 6 Dec. 2026 was a Sunday. */
export function weekdayLabel(weekDay: number, locale: string): string {
  const sunday = '2026-12-06'
  const day = new Date(`${sunday}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() + weekDay)
  return formatEventDate(day, 'UTC', locale, { weekday: 'long' })
}
