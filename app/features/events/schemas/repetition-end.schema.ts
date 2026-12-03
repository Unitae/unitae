import { z } from 'zod'
import * as m from '~/i18n/paraglide/messages'
import { isCalendarDay } from '~/shared/utils/calendar-day'

/** « Dernier jour », or « Sans fin » asked for as such: a blank date is never read as no end. */
export const repetitionEndSchema = z
  .object({ lastDay: z.string().optional(), endless: z.literal('on').optional() })
  .superRefine((value, ctx) => {
    if (value.endless == null && !isCalendarDay(value.lastDay ?? '')) {
      ctx.addIssue({ code: 'custom', path: ['lastDay'], message: m.programs_new_error_day() })
    }
  })
  .transform(value => ({ lastDay: value.endless == null ? (value.lastDay ?? '') : null }))
