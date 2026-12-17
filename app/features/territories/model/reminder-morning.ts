import { addDays, dayOf, hourOf } from '~/shared/utils/calendar-day'

/** The hour, in the congregation's zone, from which the morning's territory reminders are written. */
export const TERRITORY_REMINDER_HOUR = 9
/** How many days before its due day a territory's holder is reminded. */
export const DAYS_BEFORE_DUE = 7

/** The morning of a congregation: today, and the due day it reminds of, in its zone. */
export interface ReminderMorning {
  today: string
  dueDay: string
}

/**
 * The day `now` falls in, from 09:00 to midnight in the congregation's zone; null before. Read each hour, so a worker
 * that was down at 09:00 still reminds later that day.
 */
export function reminderMorning(now: Date, timeZone: string): ReminderMorning | null {
  if (hourOf(now, timeZone) < TERRITORY_REMINDER_HOUR) return null
  const today = dayOf(now, timeZone)
  return { today, dueDay: addDays(today, DAYS_BEFORE_DUE) }
}
