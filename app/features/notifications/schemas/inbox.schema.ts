import { z } from 'zod'

/** What the bell's panel asks: one notice read (opened), or all of them. */
export const inboxActionSchema = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('read'), id: z.coerce.number().int().positive().max(2_147_483_647) }),
  z.object({ intent: z.literal('read-all') }),
])
