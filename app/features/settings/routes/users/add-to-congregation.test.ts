import { beforeEach, describe, expect, it, vi } from 'vitest'

// Creating the record of an account that has none: the kind chosen decides the publisher status and whether a baptism
// date is kept. What reaches the service is recorded, so the tests assert on what would be written.

const { linked } = vi.hoisted(() => ({ linked: [] as unknown[] }))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) =>
    fn({ userAccount: { findUnique: () => Promise.resolve({ email: 'ana@example.com' }) } }, 1),
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: vi.fn(() => ({ flash: vi.fn() })),
  commitSession: vi.fn(() => '__session=committed'),
}))
vi.mock('~/features/settings/server/link-member-to-account.server', () => ({
  linkMemberToAccount: vi.fn((_db: unknown, _congregation: unknown, input: unknown) => {
    linked.push(input)
    return Promise.resolve({ id: 9 })
  }),
}))

const { Permission } = await import('~/shared/types/permission')
const { formRequest, respond, routeContext } = await import('~/tests/helpers/route-action')
const { action } = await import('./add-to-congregation')

const submit = (kind: string, baptismDate: string) =>
  action({
    request: formRequest('https://unitae.example.test/settings/users/42/add-to-congregation', {
      firstname: 'Ana',
      lastname: 'Roux',
      gender: 'female',
      kind,
      baptismDate,
    }),
    params: { accountId: '42' },
    context: routeContext([Permission.CanManageUsers, Permission.CanManagePublishers]),
  } as never)

beforeEach(() => {
  linked.length = 0
})

describe('add-to-congregation action', () => {
  it.each([
    ['student', false, null],
    ['unbaptized', true, null],
    ['baptized', true, new Date('2015-06-20')],
  ])('creates the record of a %s, keeping a baptism date only for the baptized', async (kind, isPublisher, stored) => {
    await respond(() => submit(kind, '2015-06-20'))
    expect(linked).toMatchObject([{ isPublisher, baptismDate: stored }])
  })

  it.each(['', 'not-a-day'])('refuses %j as the date of a baptized publisher, creating nothing', async date => {
    expect(await submit('baptized', date)).toMatchObject({ init: { status: 400 } })
    expect(linked).toEqual([])
  })
})
