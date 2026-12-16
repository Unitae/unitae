import { describe, expect, it } from 'vitest'
import { isPushEndpoint } from './push-endpoint'

describe('isPushEndpoint', () => {
  it('takes the push services of the browsers people use', () => {
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://jmt17.google.com/fcm/send/abc',
      'https://web.push.apple.com/QGx',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAA',
      'https://wns2-par02p.notify.windows.com/w/?token=x',
    ]) {
      expect(isPushEndpoint(endpoint), endpoint).toBe(true)
    }
  })

  // The server posts to it: anything else would make it call an address a visitor chose.
  it('refuses any other address, plain http, and look-alike hosts', () => {
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://evil.example/fcm.googleapis.com',
      'https://fcm.googleapis.com.evil.example/x',
      'https://localhost/push',
      'https://fcm.googleapis.com:8443/fcm/send/x',
      'https://fcm.googleapis.com@evil.example/x',
      'https://notify.windows.com.evil.example/x',
      'https://evilnotify.windows.com/x',
      'https://10.0.0.1/push',
      'not a url',
    ]) {
      expect(isPushEndpoint(endpoint), endpoint).toBe(false)
    }
  })
})
