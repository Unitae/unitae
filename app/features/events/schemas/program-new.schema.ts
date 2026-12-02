import { z } from 'zod'
import * as m from '~/i18n/paraglide/messages'
import { isCalendarDay } from '~/shared/utils/calendar-day'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
/**
 * « Créer un nouvel évènement », for an event of a kind or « Autre évènement ». `today` is the congregation's calendar day:
 * nothing is created before it.
 */
export function programmeCreationSchema(today: string) {
  const day = z
    .string({ error: () => m.programs_new_error_day() })
    .refine(value => isCalendarDay(value), { error: () => m.programs_new_error_day(), abort: true })
    .refine(value => value >= today, { error: () => m.programs_new_error_past() })

  // Its hours, or its last day over whole days, as the form sends them for the kind: createProgrammeOnDay reads the ones
  // its kind needs, ignores the others, and refuses a cleared one. Blank reads as unset here, as Conform has it: the
  // route tells a cleared field from one not sent.
  const optional = (schema: z.ZodString) => z.preprocess(value => (value === '' ? undefined : value), schema.optional())
  const single = z.object({
    mode: z.literal('single'),
    templateId: z.coerce
      .number({ error: () => m.programs_new_error_template() })
      .int()
      .positive(),
    day,
    startTime: optional(z.string()),
    endTime: optional(z.string()),
    lastDay: optional(z.string().refine(value => isCalendarDay(value), { error: () => m.programs_new_error_day() })),
  })

  // « Autre évènement »: a few hours on its day (`span` « hours »), or whole days (« days ») from its first day to its
  // last. The times are checked only for hours, the last day only for days; the server decides the rest (D59, D23).
  const freeform = z
    .object({
      mode: z.literal('freeform'),
      span: z.enum(['hours', 'days']).default('hours'),
      name: z
        .string({ error: () => m.programs_new_error_name() })
        .trim()
        .min(1, { error: () => m.programs_new_error_name() })
        .max(120),
      day,
      startTime: z.string().optional(),
      endTime: z.string().optional(),
      lastDay: z.preprocess(
        value => (value === '' ? undefined : value),
        z
          .string()
          .refine(value => isCalendarDay(value), { error: () => m.programs_new_error_day() })
          .optional(),
      ),
    })
    .superRefine((value, ctx) => {
      if (value.span === 'days') return
      const start = value.startTime ?? ''
      const end = value.endTime ?? ''
      if (!TIME.test(start)) ctx.addIssue({ code: 'custom', path: ['startTime'], message: m.programs_new_error_time() })
      if (!TIME.test(end)) ctx.addIssue({ code: 'custom', path: ['endTime'], message: m.programs_new_error_time() })
      else if (TIME.test(start) && end <= start) {
        ctx.addIssue({ code: 'custom', path: ['endTime'], message: m.programs_new_error_end_before_start() })
      }
    })

  return z.discriminatedUnion('mode', [single, freeform])
}

export type ProgrammeCreationInput = z.infer<ReturnType<typeof programmeCreationSchema>>
