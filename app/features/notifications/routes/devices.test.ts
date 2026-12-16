import { beforeEach, describe, expect, it, vi } from 'vitest'

const currentAccountContext = Symbol('account')
vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) => fn({}),
}))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
const registerPushDevice = vi.fn()
const removePushDevice = vi.fn()
const removePushEndpoint = vi.fn()
vi.mock('~/features/notifications/server/push-devices.server', () => ({
  registerPushDevice: (...args: unknown[]) => registerPushDevice(...args),
  removePushDevice: (...args: unknown[]) => removePushDevice(...args),
  removePushEndpoint: (...args: unknown[]) => removePushEndpoint(...args),
}))

vi.mock('~/features/notifications/server/push-keys.server', () => ({
  pushKeys: async () => ({ publicKey: 'BInstance', privateKey: 'x' }),
}))

const { action } = await import('./devices')
const { ValidationError } = await import('~/shared/errors/app-error.server')

const context = { get: () => ({ id: 9, congregationId: 3 }) } as never
const READER = { congregationId: 3, userId: 9 }

function post(fields: Record<string, string>) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.set(key, value)
  const request = new Request('http://localhost/me/notifications/devices', {
    method: 'POST',
    body,
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) Chrome/131.0 Safari/537.36' },
  })
  return action({ request, context } as never)
}

const P256DH = `B${'a'.repeat(86)}`
const AUTH = 'a'.repeat(22)
const SUBSCRIBE = {
  intent: 'subscribe',
  endpoint: 'https://fcm.googleapis.com/x',
  p256dh: P256DH,
  auth: AUTH,
  vapidKey: 'BInstance',
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('the signed-in person’s devices', () => {
  it('makes this browser one of their devices, with its user agent', async () => {
    await post(SUBSCRIBE)

    expect(registerPushDevice.mock.calls[0]?.slice(1)).toEqual([
      READER,
      {
        endpoint: 'https://fcm.googleapis.com/x',
        p256dh: P256DH,
        auth: AUTH,
        vapidKey: 'BInstance',
        userAgent: 'Mozilla/5.0 (Macintosh) Chrome/131.0 Safari/537.36',
      },
      'BInstance',
    ])
  })

  it('takes this browser out, or removes one of their devices', async () => {
    await post({ intent: 'unsubscribe', endpoint: 'https://fcm.googleapis.com/x' })
    await post({ intent: 'remove', id: '4' })

    expect(removePushEndpoint.mock.calls[0]?.slice(1)).toEqual([READER, 'https://fcm.googleapis.com/x'])
    expect(removePushDevice.mock.calls[0]?.slice(1)).toEqual([READER, 4])
  })

  it('refuses an address that is not a push service’s, saying why, without throwing', async () => {
    registerPushDevice.mockRejectedValue(new ValidationError('endpoint', 'Pas ce navigateur'))

    const answer = (await post(SUBSCRIBE)) as unknown as { data: { message: string }; init: { status: number } }

    expect(answer.init.status).toBe(400)
    expect(answer.data.message).toBe('Pas ce navigateur')
  })

  it('refuses keys that are not a browser’s, before anything is saved', async () => {
    const answer = (await post({ ...SUBSCRIBE, p256dh: 'short' })) as { init: { status: number } }

    expect(answer.init.status).toBe(400)
    expect(registerPushDevice).not.toHaveBeenCalled()
  })

  it('answers a failure it did not expect without throwing', async () => {
    removePushDevice.mockRejectedValue(new Error('db down'))

    const answer = (await post({ intent: 'remove', id: '4' })) as { init: { status: number } }

    expect(answer.init.status).toBe(500)
  })

  it('refuses a request it cannot read', async () => {
    const answer = (await post({ intent: 'subscribe' })) as { init: { status: number } }

    expect(answer.init.status).toBe(400)
    expect(registerPushDevice).not.toHaveBeenCalled()
  })
})
