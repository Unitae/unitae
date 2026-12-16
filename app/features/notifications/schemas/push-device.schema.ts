import { z } from 'zod'

/** What the page asks of the account's devices: this browser in (again), out, or one of them removed. */
export const pushDeviceActionSchema = z.discriminatedUnion('intent', [
  z.object({
    intent: z.literal('subscribe'),
    endpoint: z.string().min(1).max(2000),
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
    vapidKey: z.string().min(1).max(200),
  }),
  z.object({ intent: z.literal('unsubscribe'), endpoint: z.string().min(1).max(2000) }),
  z.object({ intent: z.literal('remove'), id: z.coerce.number().int().positive().max(2_147_483_647) }),
])
