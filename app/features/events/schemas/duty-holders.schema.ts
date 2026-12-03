import { z } from 'zod'
import type { DutyHolderKinds } from '~/features/events/model/duty-holder'

// Whether a duty may go to a group or a text (D61), as its form posts it: an unticked box is absent, so the form says it
// asks (`asksHolders`). One that does not, the previous image's, leaves the duty as it is.

export const dutyHoldersFields = {
  asksHolders: z.string().optional(),
  allowsGroup: z.string().optional(),
  allowsText: z.string().optional(),
}

/** The fields read: `holders`, undefined from a form that does not ask. */
export function readDutyHolders<T extends { asksHolders?: string; allowsGroup?: string; allowsText?: string }>({
  asksHolders,
  allowsGroup,
  allowsText,
  ...rest
}: T): Omit<T, 'asksHolders' | 'allowsGroup' | 'allowsText'> & { holders?: DutyHolderKinds } {
  if (asksHolders == null) return rest
  return { ...rest, holders: { allowsGroup: allowsGroup === 'on', allowsText: allowsText === 'on' } }
}
