import { beforeEach, describe, expect, it, vi } from 'vitest'

// An administrator resets an account's second step. The reset itself is the service's (tested there); here the
// route's own duties are checked: the owner is told once the reset is done, and an administrator who reset their own
// account stays signed in. The session store records which accounts were signed in again.

const { stamped, told } = vi.hoisted(() => ({ stamped: [] as number[], told: [] as [number, string][] }))

vi.mock('~/shared/infra/db.server', () => ({
  withScope: (_congregationId: number, fn: (tx: unknown) => unknown) => fn({}),
  unscopedDb: {},
}))
vi.mock('~/features/settings/server/reset-account-two-factor.server', () => ({
  resetAccountTwoFactor: vi.fn((_db: unknown, accountId: number) =>
    Promise.resolve({ id: accountId, email: 'a@b.test' }),
  ),
}))
vi.mock('~/features/authentication/index.server', () => ({
  commitSession: vi.fn(() => Promise.resolve('__session=acting')),
  getSession: vi.fn(() => Promise.resolve({ flash: vi.fn(), get: vi.fn() })),
  establishAuthenticatedSession: vi.fn((_session: unknown, accountId: number) => {
    stamped.push(accountId)
    return Promise.resolve()
  }),
  sendTwoFactorChangedEmail: vi.fn((accountId: number, change: string) => {
    told.push([accountId, change])
    return Promise.resolve(true)
  }),
}))

const { routeContext, formRequest } = await import('~/tests/helpers/route-action')
const { Permission } = await import('~/shared/types/permission')
const { action } = await import('./reset-2fa')

// The administrator is account 7; the reset targets `accountId`.
function reset(accountId: number) {
  return action({
    request: formRequest(`https://unitae.example.test/settings/users/${accountId}/reset-2fa`, {}),
    params: { accountId: String(accountId) },
    context: routeContext([Permission.CanManageUsers], { id: 7, congregationId: 1 }),
  } as never)
}

beforeEach(() => {
  stamped.length = 0
  told.length = 0
})

describe('resetting an account’s second step', () => {
  it('tells the owner once the reset is done', async () => {
    await reset(12)

    expect(told).toEqual([[12, 'reset']])
  })

  it('keeps the administrator signed in when they reset their own second step', async () => {
    await reset(7)

    expect(stamped).toEqual([7])
  })

  it('does not re-stamp anyone else’s session', async () => {
    await reset(12)

    expect(stamped).toEqual([])
  })
})
