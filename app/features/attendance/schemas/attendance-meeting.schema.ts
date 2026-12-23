import { z } from 'zod'
import { FIRST_SERVICE_YEAR } from '~/features/attendance/model/attendance-overview'
import * as m from '~/i18n/paraglide/messages'
import { isCalendarDay } from '~/shared/utils/calendar-day'

const HOURS = /^([01]\d|2[0-3]):[0-5]\d$/

/** The first day of the first service year the attendance page shows. */
export const FIRST_MEETING_DAY = `${FIRST_SERVICE_YEAR}-09-01`

// "Add a meeting", as its dialog sends it. The hours are left out for a type lasting whole days, and blank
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
  day: z
    .string()
    .refine(isCalendarDay, { error: () => m.attendance_add_error_day() })
    // The attendance page reaches no service year before it: a meeting added there could never be opened again.
    .refine(day => day >= FIRST_MEETING_DAY, { error: () => m.attendance_add_error_too_old() }),
  startTime: hours,
  endTime: hours,
})

export type AttendanceMeetingInput = z.infer<typeof attendanceMeetingSchema>
