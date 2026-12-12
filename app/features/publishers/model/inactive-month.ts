/** A calendar month, 0-indexed like PublisherActivity's `month`. */
export interface CalendarMonth {
  year: number
  month: number
}

/**
 * Inactivity always means six months in a row without preaching, whether the reports show it (the automatic rule) or
 * the secretary records it without entering them. Inactive from a month, someone did not preach in the six before it.
 */
export const INACTIVITY_MONTHS = 6

export type InactiveMonthRefusal = 'invalid' | 'future' | 'too-soon-after-baptism' | 'before-birth'

/** The dates of a person that bound the month they became inactive. */
export interface LifeDates {
  birthDate: Date | null
  baptismDate: Date | null
}

export function compareMonths(a: CalendarMonth, b: CalendarMonth): number {
  return a.year !== b.year ? a.year - b.year : a.month - b.month
}

export function addMonths({ year, month }: CalendarMonth, count: number): CalendarMonth {
  const index = year * 12 + month + count
  return { year: Math.floor(index / 12), month: ((index % 12) + 12) % 12 }
}

/** The earliest month someone can be inactive from, after a month they were active in (preached, were baptized). */
export function earliestInactiveAfter(active: CalendarMonth): CalendarMonth {
  return addMonths(active, INACTIVITY_MONTHS + 1)
}

/** The month of a birth or baptism date, stored as the day at midnight UTC as the publisher form saves it. */
export function monthOfDay(day: Date): CalendarMonth {
  return { year: day.getUTCFullYear(), month: day.getUTCMonth() }
}

/**
 * Why `since` cannot be the month someone became inactive, the congregation being in `current`, or null when it can.
 * Any month before the current one is allowed (a congregation arriving in Unitae records inactivity years old), but
 * someone is active in the month of their baptism, so inactivity starts on the 7th month after it at the earliest.
 * Without a baptism date, it cannot start before their birth. The reports where they preached bound it the same way
 * (markInactiveSince checks them).
 */
export function inactiveMonthRefusal(
  since: CalendarMonth,
  current: CalendarMonth,
  { birthDate, baptismDate }: LifeDates,
): InactiveMonthRefusal | null {
  if (!Number.isInteger(since.year) || !Number.isInteger(since.month) || since.month < 0 || since.month > 11) {
    return 'invalid'
  }
  if (compareMonths(since, current) > 0) return 'future'
  if (baptismDate && compareMonths(since, earliestInactiveAfter(monthOfDay(baptismDate))) < 0) {
    return 'too-soon-after-baptism'
  }
  if (birthDate && compareMonths(since, monthOfDay(birthDate)) < 0) return 'before-birth'
  return null
}

/**
 * The instant stored for inactivity from `since`: noon on the 1st in the server's clock, so the month stays the same
 * in any zone within twelve hours of it. Read its month with monthOfInactivity, on the server, as the S-1 does.
 */
export function inactiveSinceDate(since: CalendarMonth): Date {
  return new Date(since.year, since.month, 1, 12)
}

/**
 * The month someone became inactive, read as the S-1 reads it (wasInactiveDuring, in the server's clock). Run it on
 * the server: the instants stored before this month could be chosen (the automatic rule's midnight on the 1st, a
 * manual mark's moment) fall in another month in some zones.
 */
export function monthOfInactivity(inactiveAt: Date): CalendarMonth {
  return { year: inactiveAt.getFullYear(), month: inactiveAt.getMonth() }
}
