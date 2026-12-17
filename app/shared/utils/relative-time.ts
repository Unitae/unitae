import { getLocale } from '~/i18n/paraglide/runtime'
import { dayOf, daysBetween, isCalendarDay } from '~/shared/utils/calendar-day'

const MINUTE = 60
const HOUR = 3600
const DAY = 86400
const WEEK = 604800
const MONTH = 2592000 // 30 days
const YEAR = 31536000 // 365 days

/** The date from now (yesterday, in 3 days), in the reader's language unless told otherwise. */
export function formatRelativeTime(date: Date | string, locale: string = getLocale()): string {
  const target = date instanceof Date ? date : new Date(date)
  const now = new Date()
  const diffSeconds = Math.round((target.getTime() - now.getTime()) / 1000)
  const absDiff = Math.abs(diffSeconds)

  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })

  if (absDiff < MINUTE) return rtf.format(0, 'second')
  if (absDiff < HOUR) return rtf.format(Math.round(diffSeconds / MINUTE), 'minute')
  if (absDiff < DAY) return rtf.format(Math.round(diffSeconds / HOUR), 'hour')
  if (absDiff < WEEK) return rtf.format(Math.round(diffSeconds / DAY), 'day')
  if (absDiff < MONTH) return rtf.format(Math.round(diffSeconds / WEEK), 'week')
  if (absDiff < YEAR) return rtf.format(Math.round(diffSeconds / MONTH), 'month')

  // For dates over a year, fall back to absolute format
  return target.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })
}

export function formatAbsoluteDate(date: Date | string, locale: string = getLocale()): string {
  const target = date instanceof Date ? date : new Date(date)
  return target.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })
}

/** Up to a week, a day is said from today ("tomorrow", "in 7 days"); further, as a date. */
const RELATIVE_DAYS = 7

/**
 * A calendar day (`YYYY-MM-DD`) said from the reader's today, in `timeZone`: "today", "tomorrow", "yesterday", "in 3 days", and the
 * date ("Thursday, Dec 17") once more than a week away. Lower case, to sit inside a sentence (see `upperFirst`). For
 * words kept and read later, as a notice in the bell: worded when read, they stay true.
 */
export function formatRelativeDay(
  day: string,
  timeZone: string,
  locale: string = getLocale(),
  now: Date = new Date(),
): string {
  if (!isCalendarDay(day)) throw new RangeError(`Not a calendar day: ${day}`)
  const days = daysBetween(dayOf(now, timeZone), day)
  if (Math.abs(days) <= RELATIVE_DAYS)
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day')
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  })
}

/** The words with a capital first letter, to open a title. */
export function upperFirst(words: string, locale: string = getLocale()): string {
  return words.charAt(0).toLocaleUpperCase(locale) + words.slice(1)
}
