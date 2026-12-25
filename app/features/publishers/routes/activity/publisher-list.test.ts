import { beforeEach, describe, expect, it, vi } from 'vitest'

// The month's list: who a report is expected from. The publishers come from memory.

const { members } = vi.hoisted(() => ({ members: [] as unknown[] }))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) =>
    fn({ publisherGroup: { findMany: () => Promise.resolve([]) } }, 1),
}))
vi.mock('~/features/publishers/server/get-publisher-with-activities.server', () => ({
  getPublisherWithActivities: vi.fn(() => Promise.resolve(members)),
}))
vi.mock('~/features/publishers/server/list-theocratic-years-with-activity.server', () => ({
  listTheocraticYearsWithActivity: vi.fn(() => Promise.resolve([])),
}))

const { Permission } = await import('~/shared/types/permission')
const { routeContext } = await import('~/tests/helpers/route-action')
const { loader } = await import('./publisher-list')

const person = (id: number, fields: object = {}) => ({
  id,
  firstname: 'Ana',
  lastname: `N${id}`,
  publisherGroupId: null,
  publisherGroup: null,
  inactiveAt: null,
  createdAt: new Date('2026-12-20T10:00:00Z'),
  publisherSince: null,
  activities: [],
  ...fields,
})

async function october() {
  const result = (await loader({
    request: new Request('https://unitae.example.test/publishers/activity?month=9&year=2026'),
    params: {},
    context: routeContext([Permission.CanViewActivity]),
  } as never)) as { rows: { id: number }[]; summary: { missing: number } }
  return { ids: result.rows.map(row => row.id), missing: result.summary.missing }
}

beforeEach(() => {
  members.length = 0
})

describe('activity list loader', () => {
  it('leaves out the months a former student was not a publisher yet', async () => {
    const publisherSince = new Date('2026-11-12T10:00:00Z')
    members.push(
      person(1),
      person(2, { publisherSince }),
      person(3, { publisherSince: new Date('2026-10-12T10:00:00Z') }),
    )
    expect(await october()).toEqual({ ids: [1, 3], missing: 2 })
  })

  it('still lists a report a former student filed that month', async () => {
    const report = { id: 9, type: 'Normal', isPublisher: true, hours: null, studies: 0, notes: '', creditHours: null }
    members.push(person(2, { publisherSince: new Date('2026-11-12T10:00:00Z'), activities: [report] }))
    expect(await october()).toEqual({ ids: [2], missing: 0 })
  })
})
