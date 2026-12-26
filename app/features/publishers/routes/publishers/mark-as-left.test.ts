import { beforeEach, describe, expect, it, vi } from 'vitest'

// The departure, dated by the record's dialog. The day it sends is stored from its start in the congregation's zone;
// a day still to come is refused before anything changes.

const { calls, flashes, thrown } = vi.hoisted(() => ({
  calls: [] as { state: string; at: Date | undefined }[],
  flashes: [] as [string, string][],
  thrown: { error: null as Error | null },
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) =>
    fn({ member: { findFirst: () => ({ firstname: 'Nathan', lastname: 'GIRARD' }) } }, 1),
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: vi.fn(() => ({ flash: (kind: string, message: string) => flashes.push([kind, message]) })),
  commitSession: vi.fn(() => '__session=committed'),
}))
vi.mock('~/features/publishers/index.server', () => ({
  memberAggregate: {
    setLifecycle: vi.fn((_db, _id, _c, _a, state: string, _trigger: unknown, at: Date | undefined) => {
      if (thrown.error) throw thrown.error
      calls.push({ state, at })
    }),
  },
}))

const { formRequest, respond, routeContext } = await import('~/tests/helpers/route-action')
const { Permission } = await import('~/shared/types/permission')
const { ConflictError } = await import('~/shared/errors/app-error.server')
const { LastAdminError } = await import('~/shared/auth/permissions.server')
const { LeadsGroupError } = await import('~/features/publishers/server/member-preconditions.server')
const route = await import('./mark-as-left')

function leave(fields: Record<string, string>) {
  return respond(() =>
    route.action({
      request: formRequest('https://unitae.example.test/publishers/12/mark-as-left', fields),
      params: { publisherId: '12' },
      context: routeContext([Permission.CanManagePublisherLifecycle]),
    } as never),
  )
}

beforeEach(() => {
  calls.length = 0
  flashes.length = 0
  thrown.error = null
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-03-16T10:00:00Z'))
})

describe('marking a publisher as left', () => {
  it('dates the departure from the start of the chosen day, in the congregation’s zone', async () => {
    await leave({ leftOn: '2027-03-01' })
    expect(calls).toEqual([{ state: 'left', at: new Date('2027-02-28T23:00:00Z') }])
    expect(flashes[0]?.[0]).toBe('success')
  })

  it('takes today when the form sends no day', async () => {
    await leave({})
    expect(calls).toEqual([{ state: 'left', at: undefined }])
  })

  it('refuses a day still to come, and changes nothing', async () => {
    await leave({ leftOn: '2027-03-17' })
    expect(calls).toEqual([])
    expect(flashes).toEqual([['error', expect.stringContaining('futur')]])
  })

  it('refuses a departure dated more than a month back, which would hasten the anonymisation', async () => {
    await leave({ leftOn: '2027-02-12' })
    expect(calls).toEqual([])
    expect(flashes).toEqual([['error', expect.stringContaining('mois')]])
  })

  it('refuses a day that is not on the calendar', async () => {
    await leave({ leftOn: '2027-02-30' })
    expect(calls).toEqual([])
    expect(flashes[0]?.[0]).toBe('error')
  })

  it('says why the last administrator cannot leave', async () => {
    thrown.error = new LastAdminError()

    await leave({ leftOn: '2027-03-01' })
    expect(flashes).toEqual([['error', expect.stringContaining('dernier administrateur')]])
  })

  it('says which group needs someone else before its overseer or assistant can leave', async () => {
    thrown.error = new LeadsGroupError('Centre')

    await leave({ leftOn: '2027-03-01' })
    expect(flashes).toEqual([['error', expect.stringContaining('Centre')]])
  })

  // Only a service that refuses before writing may have its conflict shown as a message: a departure's could come after
  // writes the transaction must roll back, so it still fails the request.
  it('lets a conflict from the departure fail the request instead of flashing it', async () => {
    thrown.error = new ConflictError('conflict after a write')

    await expect(leave({ leftOn: '2027-03-01' })).rejects.toBeInstanceOf(ConflictError)
    expect(flashes).toEqual([])
  })
})
