import { describe, expect, it } from 'vitest'
import { endpointHash } from '../server/push-devices.server'
import { endpointHashOf } from './push-client'

describe('this browser among the account’s devices', () => {
  // The page finds itself in the list by this hash: both sides must agree, or "This device" never shows.
  it('hashes an endpoint as the server stores it', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc:APA91b-x_y'

    expect(await endpointHashOf({ endpoint } as PushSubscription)).toBe(endpointHash(endpoint))
  })
})
