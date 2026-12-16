import { afterEach, describe, expect, it, vi } from 'vitest'
import { endpointHash } from '../server/push-devices.server'
import { endpointHashOf, needsHomeScreen, pushStateOf } from './push-client'

describe('this browser among the account’s devices', () => {
  // The page finds itself in the list by this hash: both sides must agree, or "This device" never shows.
  it('hashes an endpoint as the server stores it', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc:APA91b-x_y'

    expect(await endpointHashOf({ endpoint } as PushSubscription)).toBe(endpointHash(endpoint))
  })
})

describe('an iPhone or iPad not opened from the home screen', () => {
  const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile Safari/604.1'
  const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.2 Safari/605.1.15'

  function browse(
    userAgent: string,
    {
      touch = 0,
      homeScreen = false,
      displayMode,
    }: { touch?: number; homeScreen?: boolean; displayMode?: boolean } = {},
  ) {
    const standaloneDisplay = displayMode ?? homeScreen
    vi.stubGlobal('navigator', { userAgent, maxTouchPoints: touch, standalone: homeScreen })
    vi.stubGlobal('window', {
      matchMedia: (query: string) => ({ matches: standaloneDisplay && query === '(display-mode: standalone)' }),
    })
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // Safari pushes only to a site added to the home screen: the page says how instead of offering to turn it on.
  it('must be added to the home screen first, an iPad (which says it is a Mac) too', () => {
    browse(IPHONE)
    expect(needsHomeScreen()).toBe(true)
    browse(IPAD, { touch: 5 })
    expect(needsHomeScreen()).toBe(true)
  })

  it('can turn push on once opened from the home screen, and a Mac never asks', () => {
    browse(IPHONE, { homeScreen: true })
    expect(needsHomeScreen()).toBe(false)
    browse(IPAD)
    expect(needsHomeScreen()).toBe(false)
  })

  it('knows it was opened from the home screen by either sign', () => {
    browse(IPHONE, { homeScreen: true, displayMode: false })
    expect(needsHomeScreen()).toBe(false)
    browse(IPHONE, { homeScreen: false, displayMode: true })
    expect(needsHomeScreen()).toBe(false)
  })

  // Before iOS 16.4 a home-screen app pushes nothing either: no steps that lead nowhere.
  it('is left unsupported before iOS 16.4', () => {
    browse(IPHONE.replace('18_2', '16_3'))
    expect(needsHomeScreen()).toBe(false)
    browse(IPHONE.replace('18_2', '16_4'))
    expect(needsHomeScreen()).toBe(true)
  })

  // Safari in a tab has no push at all: the steps come first, or the page would say this browser cannot.
  it('stands to be added to the home screen, not unsupported', async () => {
    browse(IPHONE)

    expect(await pushStateOf()).toBe('install')
  })
})
