import { beforeEach, describe, expect, it, vi } from 'vitest'

const currentAccountContext = Symbol('account')
const congregationContext = Symbol('congregation')
vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext,
  congregationContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) => fn({}),
}))
const inboxOf = vi.fn()
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('~/features/notifications/server/inbox.queries', () => ({
  inboxOf: (...args: unknown[]) => inboxOf(...args),
}))
const markInboxRead = vi.fn()
const markAllInboxRead = vi.fn()
vi.mock('~/features/notifications/server/inbox.server', () => ({
  markInboxRead: (...args: unknown[]) => markInboxRead(...args),
  markAllInboxRead: (...args: unknown[]) => markAllInboxRead(...args),
}))

const hasApplePushDevice = vi.fn(async () => false)
vi.mock('~/features/notifications/server/push-devices.queries', () => ({
  hasApplePushDevice: () => hasApplePushDevice(),
}))
vi.mock('~/features/notifications/server/push-keys.server', () => ({
  pushKeys: async () => ({ publicKey: 'BKey', privateKey: 'x' }),
}))

const { action, loader } = await import('./inbox')

const context = {
  get: (key: symbol) => (key === currentAccountContext ? { id: 9, congregationId: 3 } : { timezone: 'Europe/Paris' }),
} as never

function post(fields: Record<string, string>) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.set(key, value)
  return action({
    request: new Request('http://localhost/me/notifications/inbox', { method: 'POST', body }),
    context,
  } as never)
}

beforeEach(() => {
  vi.resetAllMocks()
  inboxOf.mockResolvedValue([])
})

describe('the bell’s route', () => {
  it('lists the signed-in person’s own notices, in their congregation’s time zone', async () => {
    await loader({ context } as never)

    expect(inboxOf.mock.calls[0]?.[1]).toEqual({ congregationId: 3, userId: 9 })
    expect(inboxOf.mock.calls[0]?.[2]).toMatchObject({ timeZone: 'Europe/Paris' })
  })

  it('marks one of their notices read', async () => {
    await post({ intent: 'read', id: '41' })

    expect(markInboxRead.mock.calls[0]?.slice(1)).toEqual([{ congregationId: 3, userId: 9 }, 41])
    expect(markAllInboxRead).not.toHaveBeenCalled()
  })

  it('marks all of them read', async () => {
    await post({ intent: 'read-all' })

    expect(markAllInboxRead.mock.calls[0]?.[1]).toEqual({ congregationId: 3, userId: 9 })
  })

  it('refuses anything else', async () => {
    const answer = (await post({ intent: 'read', id: 'x' })) as { init: { status: number } }

    expect(answer.init.status).toBe(400)
    expect(markInboxRead).not.toHaveBeenCalled()
  })

  // Called from every page: a failure is said in the panel, never by replacing the page with the error screen.
  it('answers a list it could not read, without throwing', async () => {
    inboxOf.mockRejectedValue(new Error('db down'))

    expect(await loader({ context } as never)).toEqual({ items: null, publicKey: null, hasDevice: false })
  })

  it('answers a mark it could not save, without throwing', async () => {
    markInboxRead.mockRejectedValue(new Error('db down'))

    const answer = (await post({ intent: 'read', id: '41' })) as { init: { status: number } }

    expect(answer.init.status).toBe(500)
  })

  // A device that cannot be read only keeps the iPhone steps out of the bell: the list still shows.
  it('keeps the list when the devices cannot be read', async () => {
    hasApplePushDevice.mockRejectedValueOnce(new Error('db down'))

    const answer = await loader({ context } as never)

    expect(answer.hasDevice).toBe(true)
    expect(answer.items).not.toBeNull()
  })
})
