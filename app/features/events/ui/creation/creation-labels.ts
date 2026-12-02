import type { CreationSchedule, CreationTemplate } from '~/features/events/model/programme-creation'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import * as m from '~/i18n/paraglide/messages'
import { addDays } from '~/shared/utils/calendar-day'
import { formatDay } from '~/shared/utils/format-day'

/** A Sunday: the day `weekDay` 0 falls on, the others following it. */
const A_SUNDAY = '2026-11-08'

/** « jeudi », « Thursday »: a template's weekday in the reader's language. */
export function weekdayName(weekDay: number): string {
  return formatDay(addDays(A_SUNDAY, weekDay), { weekday: 'long' })
}

/** Its hours, « 19:00 – 20:45 », or for a type made of whole days its number of days, « 7 jours » (D14). */
function hoursLabel(template: CreationTemplate): string {
  if (template.wholeDays) return m.events_kind_days({ count: template.durationDays })
  return `${template.habit.startTime} – ${template.habit.endTime}`
}

/**
 * « Habituellement le jeudi · 19:00 – 20:45 » for a kind that comes back on one day, « 8 récurrences » on several; for one
 * that does not come back, its days, else nothing: it has no hours of its own (D77).
 */
export function templateLine(template: CreationTemplate): string {
  const { usualDay, count } = template.habit
  if (usualDay != null) {
    return m.programs_new_usually({ weekday: weekdayName(usualDay), hours: hoursLabel(template) })
  }
  if (count > 1) return m.repetitions_count({ count })
  return template.wholeDays ? hoursLabel(template) : ''
}

/** What a schedule holds: « 15 parties », « 4 services ». */
export function scheduleContent(schedule: CreationSchedule): string {
  return schedule.kind === ScheduleKind.Programme
    ? m.programs_new_parts({ count: schedule.items })
    : m.programs_new_services({ count: schedule.items })
}

/** « jeu. 31 déc. ». */
export function shortDate(day: string): string {
  return formatDay(day, { weekday: 'short', day: 'numeric', month: 'short' })
}

export function chipMonth(day: string): string {
  return formatDay(day, { month: 'short' })
}

export function chipDay(day: string): string {
  return formatDay(day, { day: 'numeric' })
}
