import { describe, expect, it } from 'vitest'
import { deviceOf } from './push-device'

describe('deviceOf', () => {
  it('names the browsers and systems people subscribe from', () => {
    expect(
      deviceOf(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      ),
    ).toEqual({ browser: 'chrome', os: 'macos' })
    expect(
      deviceOf(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ browser: 'safari', os: 'iphone' })
    expect(
      deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0'),
    ).toEqual({ browser: 'edge', os: 'windows' })
    expect(deviceOf('Mozilla/5.0 (Android 15; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0')).toEqual({
      browser: 'firefox',
      os: 'android',
    })
  })

  it('says other for what it does not know', () => {
    expect(deviceOf(null)).toEqual({ browser: 'other', os: 'other' })
  })
})
