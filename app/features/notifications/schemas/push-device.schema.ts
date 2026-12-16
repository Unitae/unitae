import { z } from 'zod'
import { isPushEndpoint } from '~/features/notifications/model/push-endpoint'

/** A browser's P-256 public key (65 bytes) and its auth secret (16 bytes), base64url as the Push API gives them. */
const P256DH = /^[A-Za-z0-9_-]{86,88}={0,2}$/
const AUTH = /^[A-Za-z0-9_-]{21,24}={0,2}$/

const endpoint = z.string().min(1).max(2000)

/** What the page asks of the account's devices: this browser in (again), out, or one of them removed. */
export const pushDeviceActionSchema = z.discriminatedUnion('intent', [
  z.object({
    intent: z.literal('subscribe'),
    // Checked again by the service, which says why: an address of another push service.
    endpoint,
    p256dh: z.string().regex(P256DH),
    auth: z.string().regex(AUTH),
    vapidKey: z.string().min(1).max(200),
  }),
  z.object({ intent: z.literal('unsubscribe'), endpoint: endpoint.refine(isPushEndpoint) }),
  z.object({ intent: z.literal('remove'), id: z.coerce.number().int().positive().max(2_147_483_647) }),
])
