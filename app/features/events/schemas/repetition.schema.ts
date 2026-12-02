import { z } from 'zod'
import * as m from '~/i18n/paraglide/messages'
import { isCalendarDay } from '~/shared/utils/calendar-day'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** The longest name a repetition may give its events, as an event's own name. */
export const REPETITION_NAME_MAX = 120

const blankToUndefined = (value: unknown) => (value === '' ? undefined : value)

const name = z.preprocess(
  value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().max(REPETITION_NAME_MAX).optional(),
)

/** A repetition's name alone: what its form changes on a repetition that exists, beside its answers and people. */
export const repetitionValuesSchema = z.object({ name })

/**
 * A new repetition's rhythm and name (spec D20, D55; plan 7d-2d): its weekday, its hours on a kind of hours (a kind of
 * whole days has none), its first day and, when it has one, its last. Its answers and people are read beside it.
 */
export function repetitionCreationSchema({ wholeDays }: { wholeDays: boolean }) {
  return z
    .object({
      name,
      weekDay: z.coerce
        .number({ error: () => m.repetitions_error_weekday() })
        .int()
        .min(0, { error: () => m.repetitions_error_weekday() })
        .max(6, { error: () => m.repetitions_error_weekday() }),
      startTime: z.preprocess(blankToUndefined, z.string().optional()),
      endTime: z.preprocess(blankToUndefined, z.string().optional()),
      validFrom: z.string({ error: () => m.programs_new_error_day() }).refine(isCalendarDay, {
        error: () => m.programs_new_error_day(),
      }),
      validUntil: z.preprocess(
        blankToUndefined,
        z
          .string()
          .refine(isCalendarDay, { error: () => m.programs_new_error_day() })
          .optional(),
      ),
    })
    .superRefine((value, ctx) => {
      if (value.validUntil != null && value.validUntil < value.validFrom) {
        ctx.addIssue({ code: 'custom', path: ['validUntil'], message: m.repetitions_error_until() })
      }
      if (wholeDays) return
      const start = value.startTime ?? ''
      const end = value.endTime ?? ''
      if (!TIME.test(start)) ctx.addIssue({ code: 'custom', path: ['startTime'], message: m.programs_new_error_time() })
      if (!TIME.test(end)) ctx.addIssue({ code: 'custom', path: ['endTime'], message: m.programs_new_error_time() })
      else if (TIME.test(start) && end <= start) {
        ctx.addIssue({ code: 'custom', path: ['endTime'], message: m.programs_new_error_end_before_start() })
      }
    })
}
