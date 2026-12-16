import { beforeEach, describe, expect, it, vi } from 'vitest'

const currentAccountContext = Symbol('account')
vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext,
  congregationContext: Symbol('congregation'),
  permissionsContext: Symbol('permissions'),
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) => fn({}),
}))
const togglePreference = vi.fn()
const setPushHidesDetails = vi.fn()
vi.mock('../server/preferences.server', () => ({
  getUserPreferences: vi.fn(),
  pushHidesDetailsOf: vi.fn(),
  togglePreference: (...args: unknown[]) => togglePreference(...args),
  setPushHidesDetails: (...args: unknown[]) => setPushHidesDetails(...args),
}))
vi.mock('../server/push-keys.server', () => ({ pushKeys: vi.fn() }))
vi.mock('../server/push-devices.queries', () => ({ pushDevicesOf: vi.fn() }))

const { action } = await import('./preferences')

const context = { get: () => ({ id: 9, congregationId: 3 }) } as never

function post(fields: Record<string, string>) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.set(key, value)
  return action({
    request: new Request('http://localhost/me/notifications', { method: 'POST', body }),
    context,
  } as never)
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('the notifications page’s choices', () => {
  it('turns one channel of a notice on or off', async () => {
    await post({ notificationType: 'board.document.created', enabled: 'false', channel: 'push' })

    expect(togglePreference.mock.calls[0]?.slice(1)).toEqual([9, 3, 'board.document.created', false, 'push'])
  })

  // A page loaded before push existed sends no channel: its switch was the e-mail's.
  it('takes a choice sent without a channel for the e-mail', async () => {
    await post({ notificationType: 'board.document.created', enabled: 'true' })

    expect(togglePreference.mock.calls[0]?.[5]).toBe('email')
  })

  it('hides the detail of pushes for the whole account, and shows it again', async () => {
    setPushHidesDetails.mockResolvedValue(true)
    await post({ hideDetails: 'true' })
    await post({ hideDetails: 'false' })

    expect(setPushHidesDetails.mock.calls.map(call => call[2])).toEqual([true, false])

    expect(setPushHidesDetails.mock.calls[0]?.slice(1)).toEqual([{ congregationId: 3, userId: 9 }, true])
    expect(togglePreference).not.toHaveBeenCalled()
  })

  // Said on the page, never a switch quietly going back.
  it('answers a choice it could not save', async () => {
    setPushHidesDetails.mockResolvedValue(false)

    const answer = (await post({ hideDetails: 'true' })) as { init: { status: number } }

    expect(answer.init.status).toBe(409)
  })
})
