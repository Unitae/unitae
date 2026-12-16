import { z } from 'zod'

export const togglePreferenceSchema = z.object({
  notificationType: z.string().min(1),
  enabled: z.enum(['true', 'false']).transform(v => v === 'true'),
  channel: z.enum(['email', 'push']).default('email'),
})

/** "Hide details" turned on or off, for the whole account. */
export const hideDetailsSchema = z.object({
  hideDetails: z.enum(['true', 'false']).transform(value => value === 'true'),
})
