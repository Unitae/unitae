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
export function hoursLabel(template: {
  startTime: string
  endTime: string
  wholeDays?: boolean
  durationDays?: number
}): string {
  if (template.wholeDays) return m.events_kind_days({ count: template.durationDays ?? 1 })
  return `${template.startTime} – ${template.endTime}`
}

/** « Chaque jeudi · 19:00 – 20:45 », or « Habituellement le jeudi · … » where it can move; the hours alone otherwise. */
export function templateLine(template: CreationTemplate, usually = false): string {
  const hours = hoursLabel(template)
  if (template.weekDay == null) return hours
  const weekday = weekdayName(template.weekDay)
  return usually ? m.programs_new_usually({ weekday, hours }) : m.programs_new_every({ weekday, hours })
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

export function monthName(day: string): string {
  return formatDay(day, { month: 'long' })
}

export function chipMonth(day: string): string {
  return formatDay(day, { month: 'short' })
}

export function chipDay(day: string): string {
  return formatDay(day, { day: 'numeric' })
}

export function programmesCount(count: number): string {
  if (count === 0) return m.programs_new_count_none()
  return m.programs_new_count({ count: count })
}
