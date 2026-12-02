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

const weekDay = z.coerce
  .number({ error: () => m.repetitions_error_weekday() })
  .int()
  .min(0, { error: () => m.repetitions_error_weekday() })
  .max(6, { error: () => m.repetitions_error_weekday() })

const time = z.preprocess(blankToUndefined, z.string().optional())

const day = z.string({ error: () => m.programs_new_error_day() }).refine(isCalendarDay, {
  error: () => m.programs_new_error_day(),
})

/** Its hours, on a kind of hours: two times, the end after the start. */
function refuseHours(value: { startTime?: string; endTime?: string }, ctx: z.RefinementCtx) {
  const start = value.startTime ?? ''
  const end = value.endTime ?? ''
  if (!TIME.test(start)) ctx.addIssue({ code: 'custom', path: ['startTime'], message: m.programs_new_error_time() })
  if (!TIME.test(end)) ctx.addIssue({ code: 'custom', path: ['endTime'], message: m.programs_new_error_time() })
  else if (TIME.test(start) && end <= start) {
    ctx.addIssue({ code: 'custom', path: ['endTime'], message: m.programs_new_error_end_before_start() })
  }
}

/**
 * A new repetition's rhythm and name (spec D20, D55; plan 7d-2d): its weekday, its hours on a kind of hours (a kind of
 * whole days has none), its first day and, when it has one, its last. Its answers and people are read beside it.
 */
export function repetitionCreationSchema({ wholeDays }: { wholeDays: boolean }) {
  return z
    .object({
      name,
      weekDay,
      startTime: time,
      endTime: time,
      validFrom: day,
      validUntil: z.preprocess(blankToUndefined, day.optional()),
    })
    .superRefine((value, ctx) => {
      if (value.validUntil != null && value.validUntil < value.validFrom) {
        ctx.addIssue({ code: 'custom', path: ['validUntil'], message: m.repetitions_error_until() })
      }
      if (!wholeDays) refuseHours(value, ctx)
    })
}

/**
 * A repetition's change (spec D57; plan 7d-3a): its weekday, hours and name as they become from `from` on, and whether
 * the prepared events follow. Its answers and people are read beside it.
 */
export function repetitionChangeSchema({ wholeDays }: { wholeDays: boolean }) {
  return z
    .object({
      name,
      weekDay,
      startTime: time,
      endTime: time,
      from: day,
      movePrepared: z
        .string()
        .optional()
        .transform(value => value === 'on'),
    })
    .superRefine((value, ctx) => {
      if (!wholeDays) refuseHours(value, ctx)
    })
}
