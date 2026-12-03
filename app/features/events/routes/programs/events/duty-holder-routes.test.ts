import { beforeEach, describe, expect, it, vi } from 'vitest'

// What the two routes of a duty make of its holder (D13, D24): who the form names is given the duty, and those told are
// its previous holder's and its new one's, a group's through its overseer and its assistant. The real diffs run over an
// in-memory group table; the writers and the rights are faked.

type Holder = { assigneeId: number | null; assigneeGroupId: number | null; assigneeText: string | null }
interface Diff {
  previousMemberId: number | null
  newMemberId: number | null
  group?: string
}

const { state } = vi.hoisted(() => ({
  state: {
    previous: { assigneeId: null, assigneeGroupId: null, assigneeText: null } as Holder,
    given: [] as unknown[],
    refusal: null as string | null,
    flashes: [] as string[],
    diffs: [] as Diff[],
  },
}))

const GROUPS = [
  { id: 1, congregationId: 1, name: 'Nord', responsibleId: 20, deputyId: 21 },
  { id: 2, congregationId: 1, name: 'Sud', responsibleId: 30, deputyId: null },
]
const db = {
  item: { findFirst: () => Promise.resolve({ name: 'Nettoyage' }) },
  publisherGroup: {
    findFirst: ({ where }: { where: { id: number; congregationId: number } }) =>
      Promise.resolve(
        GROUPS.find(each => each.id === where.id && each.congregationId === where.congregationId) ?? null,
      ),
  },
}

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) => fn(db),
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: () => Promise.resolve({ flash: (kind: string) => state.flashes.push(kind) }),
  commitSession: () => Promise.resolve(''),
}))
vi.mock('~/features/events/server/programme-event.queries', () => ({
  findProgrammeEvent: () => Promise.resolve({ id: 40, templateId: 3, name: 'Semaine', startDate: new Date() }),
}))
vi.mock('~/features/events/server/events-auth.server', () => ({
  resolveEventItem: () => Promise.resolve(901),
  scheduleOfItems: () => Promise.resolve(2),
}))
vi.mock('~/features/events/server/schedule-rights.server', () => ({ canFillSchedule: () => Promise.resolve(true) }))
vi.mock('~/features/events/server/service-assignee.server', () => ({
  giveDuty: (_db: unknown, id: number, holder: unknown, congregationId: number, actorId: number) => {
    state.given.push({ id, holder, congregationId, actorId })
    return Promise.resolve(
      state.refusal == null ? { assignment: { id }, previous: state.previous } : { error: state.refusal },
    )
  },
}))
vi.mock('~/features/events/server/event-part-assignments.server', () => ({
  unassignPart: () => Promise.resolve(null),
  unassignServicePart: (_db: unknown, id: number) =>
    Promise.resolve({ assignment: { id }, previous: state.previous, previousAssigneeId: state.previous.assigneeId }),
}))
vi.mock('~/features/events/server/notify-assignment.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/features/events/server/notify-assignment.server')>()),
  dispatchAssignmentDiffs: async (_db: unknown, _ctx: unknown, changes: Diff[] | (() => Promise<Diff[]>)) => {
    state.diffs = typeof changes === 'function' ? await changes() : changes
  },
}))

const { Permission } = await import('~/shared/types/permission')
const { formRequest, routeContext } = await import('~/tests/helpers/route-action')
const assignService = await import('./assign-service')
const removeAssignment = await import('./remove-assignment')

const context = () => routeContext([Permission.CanAssignProgramParts])
const params = { eventId: '40' }
const give = (assigneeId: string) =>
  assignService.action({
    request: formRequest('https://unitae.example.test/programs/events/40/assign-service', {
      itemId: '901',
      assigneeId,
    }),
    params,
    context: context(),
  } as never)
const free = () =>
  removeAssignment.action({
    request: new Request('https://unitae.example.test/programs/events/40/remove-assignment?type=service&item=901', {
      method: 'POST',
    }),
    params,
    context: context(),
  } as never)

const open: Holder = { assigneeId: null, assigneeGroupId: null, assigneeText: null }
const told = () =>
  state.diffs.map(({ previousMemberId, newMemberId, group }) =>
    [newMemberId == null ? `-${previousMemberId}` : `+${newMemberId}`, group].filter(Boolean).join(' '),
  )

beforeEach(() => {
  state.previous = open
  state.given = []
  state.refusal = null
  state.flashes = []
  state.diffs = []
})

describe('giving a duty', () => {
  it.each([
    ['12', { kind: 'person', id: 12 }, ['+12']],
    ['group:1', { kind: 'group', id: 1 }, ['+20 Nord', '+21 Nord']],
    ['text:Mairie', { kind: 'text', text: 'Mairie' }, []],
    ['', { kind: 'none' }, []],
  ])('« %s » gives it to whom it names, who is told', async (value, holder, expected) => {
    await give(value)
    expect(state.given).toEqual([expect.objectContaining({ id: 901, holder, congregationId: 1 })])
    expect(told()).toEqual(expected)
    expect(state.flashes).toEqual(['success'])
  })

  it('tells who had it before', async () => {
    state.previous = { ...open, assigneeGroupId: 1 }
    await give('group:2')
    expect(told()).toEqual(['-20 Nord', '-21 Nord', '+30 Sud'])
    state.previous = { ...open, assigneeId: 12 }
    await give('text:Mairie')
    expect(told()).toEqual(['-12'])
  })

  it('tells nobody when it is refused', async () => {
    state.refusal = 'non'
    await give('group:1')
    expect(state.diffs).toEqual([])
    expect(state.flashes).toEqual(['error'])
  })

  it('writes nothing for a value the picker cannot have written', async () => {
    const response = (await give('group:x')) as { init?: { status?: number } }
    expect(response.init?.status).toBe(400)
    expect(state.given).toEqual([])
  })
})

describe('taking a duty back', () => {
  it('tells the group that had it', async () => {
    state.previous = { ...open, assigneeGroupId: 1 }
    await free()
    expect(told()).toEqual(['-20 Nord', '-21 Nord'])
  })

  it('tells nobody of a text', async () => {
    state.previous = { ...open, assigneeText: 'Mairie' }
    await free()
    expect(told()).toEqual([])
  })
})
