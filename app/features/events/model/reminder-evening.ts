import { addDays, dayOf, hourOf, startOfDay } from '~/shared/utils/calendar-day'

/** The hour, in the congregation's zone, from which the evening's reminders are written. */
export const REMINDER_HOUR = 18

/** The evening of a congregation: today's and tomorrow's days, and when today began, in its zone. */
export interface ReminderEvening {
  today: string
  tomorrow: string
  todayStarts: Date
}

/**
 * The evening `now` falls in, from 18:00 to midnight in the congregation's zone; null before. Read each hour, so a
 * worker that was down at 18:00 still reminds later that evening.
 */
export function reminderEvening(now: Date, timeZone: string): ReminderEvening | null {
  if (hourOf(now, timeZone) < REMINDER_HOUR) return null
  const today = dayOf(now, timeZone)
  return { today, tomorrow: addDays(today, 1), todayStarts: startOfDay(today, timeZone) }
}
