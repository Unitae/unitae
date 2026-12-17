import { addDays, dayOf, hourOf } from '~/shared/utils/calendar-day'

/** The hour, in the congregation's zone, from which the morning's territory reminders are written. */
export const TERRITORY_REMINDER_HOUR = 9
/** How many days before its due day a territory's holder is reminded. */
export const DAYS_BEFORE_DUE = 7

/** The morning of a congregation, in its zone: today, and the last due day it reminds of. */
export interface ReminderMorning {
  today: string
  /** A week from today: territories due from tomorrow to this day are reminded of. */
  until: string
}

/**
 * The day `now` falls in, from 09:00 until midnight in the congregation's zone; null before. Read each hour, so a
 * worker that was down at 09:00 still reminds later that day.
 */
export function reminderMorning(now: Date, timeZone: string): ReminderMorning | null {
  if (hourOf(now, timeZone) < TERRITORY_REMINDER_HOUR) return null
  const today = dayOf(now, timeZone)
  return { today, until: addDays(today, DAYS_BEFORE_DUE) }
}
