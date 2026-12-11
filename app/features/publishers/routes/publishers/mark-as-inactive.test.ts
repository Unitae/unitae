import { beforeEach, describe, expect, it, vi } from 'vitest'

// Inactivity, from the month the record's dialog sends: this month when it sends none. The month still running is the
// congregation's. What the aggregate refuses comes back as the error, in its own words.

const { calls, flashes, refusal } = vi.hoisted(() => ({
  calls: [] as { since: unknown; current: unknown }[],
  flashes: [] as [string, string][],
  refusal: { error: null as Error | null },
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
  markInactiveSince: vi.fn((_db, _id, _c, _a, since: unknown, current: unknown) => {
    if (refusal.error) throw refusal.error
    calls.push({ since, current })
  }),
}))

const { formRequest, respond, routeContext } = await import('~/tests/helpers/route-action')
const { Permission } = await import('~/shared/types/permission')
const { ConflictError, ValidationError } = await import('~/shared/errors/app-error.server')
const route = await import('./mark-as-inactive')

function markInactive(fields: Record<string, string>) {
  return respond(() =>
    route.action({
      request: formRequest('https://unitae.example.test/publishers/12/mark-as-inactive', fields),
      params: { publisherId: '12' },
      context: routeContext([Permission.CanManagePublisherLifecycle]),
    } as never),
  )
}

beforeEach(() => {
  calls.length = 0
  flashes.length = 0
  refusal.error = null
  vi.useFakeTimers({ toFake: ['Date'] })
  // Still 31 December in UTC, already January in Paris: the congregation's month is the one running.
  vi.setSystemTime(new Date('2026-12-31T23:30:00Z'))
})

describe('marking a publisher as inactive', () => {
  it('takes the month the dialog sends, against the month running in the congregation', async () => {
    await markInactive({ month: '2', year: '2024' })

    expect(calls).toEqual([{ since: { year: 2024, month: 2 }, current: { year: 2027, month: 0 } }])
    expect(flashes[0]?.[0]).toBe('success')
  })

  it('takes the month running when the dialog sends none', async () => {
    await markInactive({})

    expect(calls).toEqual([{ since: { year: 2027, month: 0 }, current: { year: 2027, month: 0 } }])
  })

  it('says why the month was refused, in the words of the refusal', async () => {
    refusal.error = new ConflictError('A report says Nathan GIRARD preached in April 2026. Remove that report first.')

    await markInactive({ month: '2', year: '2026' })

    expect(flashes).toEqual([
      ['error', 'A report says Nathan GIRARD preached in April 2026. Remove that report first.'],
    ])
  })

  it('says why the month does not hold, in the words of the refusal', async () => {
    refusal.error = new ValidationError('since', 'The month cannot be in the future.')

    await markInactive({ month: '0', year: '2028' })

    expect(flashes).toEqual([['error', 'The month cannot be in the future.']])
  })

  it('refuses a month sent without its year, or a correction without a month, changing nothing', async () => {
    await markInactive({ month: '2' })
    await markInactive({ correction: '1' })

    expect(calls).toEqual([])
    expect(flashes.map(([kind]) => kind)).toEqual(['error', 'error'])
  })

  it('names a correction as one', async () => {
    await markInactive({ month: '2', year: '2026', correction: '1' })
    await markInactive({ month: '2', year: '2026' })

    expect(flashes[0]?.[0]).toBe('success')
    expect(flashes[0]?.[1]).not.toEqual(flashes[1]?.[1])
  })
})
