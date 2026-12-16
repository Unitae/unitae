import { describe, expect, it, vi } from 'vitest'
import { hasApplePushDevice, pushDevicesOf, pushTargetsOf } from './push-devices.queries'

const reader = { congregationId: 3, userId: 9 }

describe('the reader’s devices', () => {
  it('lists the reader’s own, the newest first, dates written out, never their addresses', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 1,
        browser: 'chrome',
        os: 'macos',
        endpointHash: 'h',
        createdAt: new Date('2026-12-16T10:00:00Z'),
        lastPushAt: null,
      },
    ])

    const devices = await pushDevicesOf({ pushDevice: { findMany } } as never, reader)

    expect(devices).toEqual([
      {
        id: 1,
        browser: 'chrome',
        os: 'macos',
        endpointHash: 'h',
        createdAt: '2026-12-16T10:00:00.000Z',
        lastPushAt: null,
      },
    ])
    const [args] = findMany.mock.calls[0] ?? []
    expect(args.where).toEqual({ userId: 9, congregationId: 3 })
    expect(args.select).not.toHaveProperty('endpoint')
  })

  it('gives the sender the reader’s own targets only', async () => {
    const findMany = vi.fn().mockResolvedValue([])

    await pushTargetsOf({ pushDevice: { findMany } } as never, reader)

    expect(findMany.mock.calls[0]?.[0]?.where).toEqual({ userId: 9, congregationId: 3 })
  })

  // The bell's iPhone steps stop once the reader pushes to Apple's service, never on another reader's device.
  it('knows whether the reader pushes to an Apple device', async () => {
    const findFirst = vi.fn().mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce(null)
    const db = { pushDevice: { findFirst } } as never

    expect(await hasApplePushDevice(db, reader)).toBe(true)
    expect(await hasApplePushDevice(db, reader)).toBe(false)
    expect(findFirst.mock.calls[0]?.[0]?.where).toEqual({
      userId: 9,
      congregationId: 3,
      endpoint: { contains: '.push.apple.com/' },
    })
  })
})
