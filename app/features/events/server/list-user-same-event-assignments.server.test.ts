import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { item: { findMany: vi.fn() } },
}))

const { listUserSameEventAssignments } = await import('./list-user-same-event-assignments.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

type Args = { where: Record<string, unknown>; select?: Record<string, unknown> }

/** The schedule kind a query names at its top level: PART_ITEMS (programme) or SERVICE_ITEMS (duty) spread into `AND`. */
function kindOf(where: Record<string, unknown>): string | undefined {
  const clauses = Array.isArray(where.AND) ? (where.AND as { schedule?: { kind?: string } }[]) : []
  return clauses.find(clause => clause.schedule?.kind)?.schedule?.kind
}

/** Answers the part query with `parts` and the service query with `services`, and keeps the calls to read them back. */
function answerItems(parts: object[], services: object[]) {
  vi.mocked(db.item.findMany).mockImplementation((async (args: Args) =>
    kindOf(args.where) === 'programme' ? parts : services) as never)
}

function queryOf(kind: 'programme' | 'duty'): Args {
  const call = vi
    .mocked(db.item.findMany)
    .mock.calls.map(([args]) => args as Args)
    .find(args => kindOf(args.where) === kind)
  if (!call) throw new Error(`no ${kind} query`)
  return call
}

beforeEach(() => {
  vi.resetAllMocks()
  answerItems([], [])
})

describe('listUserSameEventAssignments', () => {
  // The part being edited is left out for its room being edited only (parallel rooms): held in another of its rooms,
  // it is another assignment.
  const row = (roomId: number, key: string | null, assigneeId: number | null) => ({
    roomId,
    assigneeId,
    assistantId: null,
    room: { key },
  })
  const parts = [
    { id: 42, name: 'Lecture', section: 'Ministère', rooms: [row(1, 'main', 5), row(2, null, 6)] },
    { id: 43, name: 'Prière', section: 'Ministère', rooms: [row(3, 'main', 5)] },
  ]

  it('leaves out the part being edited when the person holds it in that room only', async () => {
    answerItems(parts, [])
    const result = await listUserSameEventAssignments(db, {
      userId: 5,
      eventId: 10,
      congregationId: 1,
      excludePartAssignmentId: 42,
    })
    expect(result.map(each => each.name)).toEqual(['Prière'])
  })

  it('keeps the part being edited when the person holds another of its rooms', async () => {
    answerItems(parts, [])
    const result = await listUserSameEventAssignments(db, {
      userId: 5,
      eventId: 10,
      congregationId: 1,
      excludePartAssignmentId: 42,
      roomId: 2,
    })
    expect(result.map(each => each.name)).toEqual(['Lecture', 'Prière'])
  })

  it('keeps every part when no part is being edited', async () => {
    answerItems(parts, [])
    const result = await listUserSameEventAssignments(db, { userId: 5, eventId: 10, congregationId: 1 })
    expect(result.map(each => each.name)).toEqual(['Lecture', 'Prière'])
  })

  it('excludes the given service assignment id from the service query when provided', async () => {
    await listUserSameEventAssignments(db, {
      userId: 5,
      eventId: 10,
      congregationId: 1,
      excludeServiceAssignmentId: 77,
    })

    expect(queryOf('duty').where).toMatchObject({ NOT: { id: 77 } })
  })

  it('does not filter the service query when excludeServiceAssignmentId is omitted', async () => {
    await listUserSameEventAssignments(db, { userId: 5, eventId: 10, congregationId: 1 })

    expect(queryOf('duty').where).not.toHaveProperty('NOT')
  })

  it('returns parts tagged "part" and services tagged "service", parts first', async () => {
    answerItems([{ id: 1, name: 'Reading', section: 'Ministry' }], [{ id: 2, name: 'Sound' }])

    const result = await listUserSameEventAssignments(db, { userId: 5, eventId: 10, congregationId: 1 })

    expect(result).toEqual([
      { type: 'part', name: 'Reading', section: 'Ministry' },
      { type: 'service', name: 'Sound' },
    ])
  })
})
