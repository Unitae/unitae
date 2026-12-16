import { z } from 'zod'
import * as m from '~/i18n/paraglide/messages'
import { isCalendarDay } from '~/shared/utils/calendar-day'

const HOURS = /^([01]\d|2[0-3]):[0-5]\d$/

// « Ajouter une réunion », as its dialog sends it. The hours are left out for a type lasting whole days, and blank
// when nobody knows them: the server takes its type's, or asks for them.
const hours = z
  .string()
  .optional()
  .transform(value => (value == null || value.trim() === '' ? undefined : value.trim()))
  .refine(value => value == null || HOURS.test(value), { error: () => m.programs_new_error_time() })

export const attendanceMeetingSchema = z.object({
  templateId: z.coerce
    .number()
    .int()
    .positive({ error: () => m.attendance_add_error_type() }),
  day: z.string().refine(isCalendarDay, { error: () => m.attendance_add_error_day() }),
  startTime: hours,
  endTime: hours,
})

export type AttendanceMeetingInput = z.infer<typeof attendanceMeetingSchema>
