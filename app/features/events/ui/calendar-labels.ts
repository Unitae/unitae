import { getLocale } from '~/i18n/paraglide/runtime'
import { addDays } from '~/shared/utils/calendar-day'

/** A `YYYY-MM-DD` day written in the reader's language, read at noon in UTC so no zone moves it. */
export function dayLabel(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(getLocale(), { timeZone: 'UTC', ...options })
}

/**
 * « 30 nov. – 6 déc. 2026 »: built from two dates rather than `formatRange`, whose spacing differs between the server's
 * and the browser's Intl and would make the page render twice.
 */
export function weekRange(monday: string): string {
  const sunday = addDays(monday, 6)
  const year = monday.slice(0, 4) === sunday.slice(0, 4) ? {} : { year: 'numeric' as const }
  return `${dayLabel(monday, { day: 'numeric', month: 'short', ...year })} – ${dayLabel(sunday, { day: 'numeric', month: 'short', year: 'numeric' })}`
}
