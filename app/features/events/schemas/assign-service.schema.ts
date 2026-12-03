import { z } from 'zod'
import { type GivenHolder, readDutyHolderValue } from '~/features/events/model/duty-holder'
import * as m from '~/i18n/paraglide/messages'

export const assignServiceSchema = z.object({
  // The item's id (plan T12). `assignmentId` is the old row's, from a form the previous image rendered during the
  // rollout: the route translates it.
  itemId: z.string().optional(),
  assignmentId: z.string().optional(),
  // Who holds it, as the picker writes it (dutyHolderValue). The previous image reads a number here: it refuses a group
  // or a text, rather than clear the duty.
  assigneeId: z
    .string()
    .optional()
    .transform((value, ctx): GivenHolder => {
      const holder = readDutyHolderValue(value)
      if (holder != null) return holder
      ctx.addIssue({ code: 'custom', message: m.programs_assign_service_unreadable() })
      return z.NEVER
    }),
})

export type AssignServiceInput = z.infer<typeof assignServiceSchema>
