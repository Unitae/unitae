import { describe, expect, it, vi } from 'vitest'

// What the event editor sends (D38, D45, D54, D59): « Modifier la réunion » changes the event's own fields and gets no
// item of any schedule, whose drafts its kind's responsible may not see, except the duties of the in-form schedules the
// reader fills, apart; « Modifier le planning » gets its schedule's items alone, for whoever may change that schedule.
// The rights are faked (their integration tests own them).

const currentAccountContext = Symbol('currentAccountContext')
const permissionsContext = Symbol('permissionsContext')
const congregationContext = Symbol('congregationContext')

// The congregation's members as the database holds them: a query gets every key its select turns on (a sentinel where
// the fixture has none, so selecting more than the names shows), the whole row without one, and a member who left
// unless it asks for leftAt: null (leftAt: undefined filters nothing in Prisma).
type MemberQuery = { where?: { leftAt?: null | undefined }; select?: Record<string, unknown> }
const members = vi.hoisted(() => (args: MemberQuery) => {
  const rows = [
    { id: 90, firstname: 'Alain', lastname: 'DUBOIS', phone: '0611111111', email: 'alain@example.test', leftAt: null },
    {
      id: 91,
      firstname: 'Parti',
      lastname: 'AILLEURS',
      phone: '0622222222',
      email: 'parti@example.test',
      leftAt: new Date('2026-01-01'),
    },
  ]
  const kept = args.where?.leftAt === null ? rows.filter(row => row.leftAt === null) : rows
  const select = args.select
  if (select == null) return kept
  const keys = Object.keys(select).filter(key => select[key] != null && select[key] !== false)
  return kept.map(row =>
    Object.fromEntries(
      keys.map(key => [key, key in row ? (row as Record<string, unknown>)[key] : `unexpected-${key}`]),
    ),
  )
})

const state = vi.hoisted(() => ({
  changesEvent: true,
  changeable: [] as number[],
  inForm: [] as { id: number; name: string | null }[],
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  currentAccountContext,
  permissionsContext,
  congregationContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) =>
    fn({ member: { findMany: (args: MemberQuery) => Promise.resolve(members(args)) } }),
}))
vi.mock('~/features/events/server/event-part-assignments.server', () => ({
  getEventProgramme: () =>
    Promise.resolve({
      id: 40,
      name: 'Réunion',
      templateId: 3,
      schedules: [
        { id: 1, kind: 'programme', name: null },
        { id: 2, kind: 'duty', name: 'Services' },
        { id: 3, kind: 'duty', name: 'Visioconférence' },
      ],
      eventParts: [{ id: 11, name: 'Joyaux', section: null, track: null }],
      // A service of no schedule (written before schedules) is the first duties schedule's.
      eventServiceParts: [
        { id: 21, name: 'Sono', scheduleId: 2 },
        { id: 22, name: 'Estrade', scheduleId: null, holder: { kind: 'group', id: 5, name: 'Nord' } },
        {
          id: 31,
          name: 'Hôte',
          scheduleId: 3,
          assigneeId: 90,
          hasConflict: false,
          // The whole Member row, as the event's programme loads it: none of it but the name may leave the server.
          assignee: {
            id: 90,
            firstname: 'Alain',
            lastname: 'DUBOIS',
            phone: '0600000000',
            email: 'alain@example.test',
            address: '1 rue du Test',
            birthDate: new Date('1970-01-01'),
            isAnointed: false,
          },
        },
      ],
    }),
}))
vi.mock('~/features/events/server/schedule-rights.server', () => ({
  canChangeEvent: () => Promise.resolve(state.changesEvent),
  canFillSchedule: () => Promise.resolve(true),
}))
vi.mock('~/features/events/server/schedule-changes.server', () => ({
  canChangeSchedule: (_db: unknown, _can: unknown, _user: number, scheduleId: number) =>
    Promise.resolve(state.changeable.includes(scheduleId)),
}))
vi.mock('~/features/events/server/allowed-roles.queries', () => ({
  getPartAssignmentAllowedRoleIdsForParts: () => Promise.resolve(new Map()),
  getServicePartAssignmentAllowedRoleIdsForParts: () => Promise.resolve(new Map()),
}))
vi.mock('~/features/events/server/event-part-rooms.queries', () => ({
  meetingPartPlaces: () => Promise.resolve({ rooms: [], published: false, parts: {} }),
}))
vi.mock('~/features/events/server/part-presets.queries', () => ({ listPartPresets: () => Promise.resolve([]) }))
vi.mock('~/shared/domain/roles.server', () => ({ listRoles: () => Promise.resolve([]) }))
// The kind's questions (D15, D60): asked on « Modifier la réunion » only.
const FIELD_FORM = {
  fields: [{ id: 5, name: 'Lieu', type: 'text', options: [], showOnDocuments: true }],
  answers: [],
  people: [],
}
vi.mock('~/features/events/server/kind-fields.queries', () => ({ eventFieldForm: () => Promise.resolve(FIELD_FORM) }))
// What a repetition says of the event is its own integration test's: none here.
vi.mock('~/features/events/server/event-own-values.queries', () => ({
  repetitionOriginOf: () => Promise.resolve(null),
}))
// Who it is for (D81): the services' own tests own the rules; the meeting's form carries it.
const AUDIENCE = { restricted: true, groups: [2], roles: [], members: [] }
const CHOICES = { groups: [{ id: 2, name: 'Nord' }], roles: [], people: [] }
vi.mock('~/features/events/server/event-audience.server', () => ({ audienceOf: () => Promise.resolve(AUDIENCE) }))
vi.mock('~/features/events/server/audience-choices.queries', () => ({
  audienceChoices: () => Promise.resolve(CHOICES),
}))
// The schedules its kind fills in the form (D59) that the reader fills: the query's own test owns the rule.
vi.mock('~/features/events/server/in-form-schedules.queries', () => ({
  inFormSchedules: () => Promise.resolve(state.inForm),
}))
vi.mock('~/features/events/server/assignment-candidates.server', () => ({
  buildAssignmentCandidates: (_db: unknown, event: { eventServiceParts: { id: number }[] }) =>
    Promise.resolve({
      partCandidates: {},
      serviceCandidates: Object.fromEntries(event.eventServiceParts.map(s => [s.id, [90]])),
    }),
}))

const { loadEditor } = await import('./_edit-event-editor.server')
const { respond } = await import('~/tests/helpers/route-action')

const context = {
  get: (key: symbol) =>
    key === currentAccountContext
      ? { id: 7, congregationId: 1 }
      : key === permissionsContext
        ? new Set()
        : { timezone: 'Europe/Paris' },
} as never

type Editor = {
  event: { schedules: { id: number }[]; eventParts: { id: number }[]; eventServiceParts: { id: number }[] }
  meetingRooms?: unknown
  canFillParts: boolean
  canFillServices: boolean
}
const items = (data: unknown) => {
  const { event } = data as Editor
  return { parts: event.eventParts.map(part => part.id), services: event.eventServiceParts.map(each => each.id) }
}
const load = (focusId: number | null) => loadEditor({ params: { eventId: '40' }, context } as never, focusId)

describe('the event editor', () => {
  it('sends « Modifier la réunion » no schedule, no item and no room', async () => {
    const data = (await load(null)) as Editor
    expect(items(data)).toEqual({ parts: [], services: [] })
    expect(data.event.schedules).toEqual([])
    expect(data).not.toHaveProperty('meetingRooms')
    expect(data).toMatchObject({ canFillParts: false, canFillServices: false, fieldForm: FIELD_FORM })
  })

  // « Pour qui » (D81) on the meeting's own form, never on « Modifier le planning ».
  it('sends who it is for on « Modifier la réunion » alone', async () => {
    expect(await load(null)).toMatchObject({ audienceForm: { value: AUDIENCE, choices: CHOICES } })
    state.changeable = [3]
    try {
      expect(await load(3)).not.toHaveProperty('audienceForm')
    } finally {
      state.changeable = []
    }
  })

  // D59: an in-form schedule's duties are filled in place, its own and nothing of the others'.
  it('sends « Modifier la réunion » the duties of each in-form schedule the reader fills, alone', async () => {
    state.inForm = [{ id: 3, name: 'Visioconférence' }]
    try {
      const data = (await load(null)) as Editor & {
        inForm?: {
          schedules: { id: number; name: string | null }[]
          services: Record<string, unknown>[]
          serviceCandidates: Record<string, unknown>
          users: Record<string, unknown>[]
        }
        serviceCandidates?: unknown
      }
      expect(data.inForm?.schedules).toEqual([{ id: 3, name: 'Visioconférence' }])
      expect(data.inForm?.services.map(each => each.id)).toEqual([31])
      expect(data.inForm).toMatchObject({ users: [{ id: 90 }], serviceCandidates: { 31: [90] } })
      expect(Object.keys(data.inForm?.serviceCandidates ?? {})).toEqual(['31'])
      // The members who may be picked: still in the congregation, their name and nothing else.
      expect(data.inForm).toMatchObject({ users: [{ id: 90, firstname: 'Alain', lastname: 'DUBOIS' }] })
      expect(Object.keys(data.inForm?.users[0] ?? {})).toEqual(['id', 'firstname', 'lastname'])
      // Nothing private anywhere in what the form is sent.
      const sent = JSON.stringify(data.inForm)
      for (const secret of ['example.test', '0600000000', '0611111111', '0622222222', '1 rue du Test']) {
        expect(sent).not.toContain(secret)
      }
      // Each duty with what the form shows and nothing else: its assignee's name, never the rest of the Member row.
      expect(data.inForm?.services).toEqual([
        {
          id: 31,
          name: 'Hôte',
          scheduleId: 3,
          assigneeId: 90,
          hasConflict: false,
          assignee: { firstname: 'Alain', lastname: 'DUBOIS' },
        },
      ])
      // The event's own items stay empty: the in-form duties go apart.
      expect(items(data)).toEqual({ parts: [], services: [] })
      // A duty of no schedule is the first duties schedule's, and is sent as that schedule's.
      state.inForm = [{ id: 2, name: 'Services' }]
      const first = (await load(null)) as {
        inForm?: { services: { id: number; scheduleId: number; holder?: unknown }[] }
      }
      expect(first.inForm?.services.map(each => [each.id, each.scheduleId])).toEqual([
        [21, 2],
        [22, 2],
      ])
      // A duty a group or a text holds says so (D13), an open one nothing more.
      expect(first.inForm?.services.map(each => each.holder)).toEqual([
        undefined,
        { kind: 'group', id: 5, name: 'Nord' },
      ])
    } finally {
      state.inForm = []
    }
  })

  it('sends no in-form section when the reader fills none, nor on « Modifier le planning »', async () => {
    expect(await load(null)).not.toHaveProperty('inForm')
    state.inForm = [{ id: 3, name: 'Visioconférence' }]
    state.changeable = [3]
    try {
      expect(await load(3)).not.toHaveProperty('inForm')
    } finally {
      state.inForm = []
      state.changeable = []
    }
  })

  it('refuses « Modifier la réunion » to whoever may not change the event', async () => {
    state.changesEvent = false
    try {
      const response = await respond(() => load(null))
      expect(response.headers.get('Location')).toBe('/programs')
    } finally {
      state.changesEvent = true
    }
  })

  it('sends « Modifier le planning » that schedule’s items alone, whoever changes the event', async () => {
    state.changesEvent = false
    state.changeable = [1, 2, 3]
    try {
      const programme = (await load(1)) as Editor
      expect(items(programme)).toEqual({ parts: [11], services: [] })
      expect(programme.event.schedules.map(schedule => schedule.id)).toEqual([1])
      expect(programme).toMatchObject({ canFillParts: true, canFillServices: false, meetingRooms: {} })
      // A schedule's own page asks none of the kind's questions.
      expect(programme).not.toHaveProperty('fieldForm')
      const duties = (await load(2)) as Editor
      expect(items(duties)).toEqual({ parts: [], services: [21, 22] })
      expect(duties.event.schedules.map(schedule => schedule.id)).toEqual([2])
      expect(duties).not.toHaveProperty('meetingRooms')
      expect(duties).toMatchObject({ canFillParts: false, canFillServices: true })
      expect(items(await load(3))).toEqual({ parts: [], services: [31] })
    } finally {
      state.changesEvent = true
      state.changeable = []
    }
  })

  it('sends back to the event a schedule the caller may not change, or one that is not the event’s', async () => {
    state.changeable = [1]
    for (const focusId of [2, 99]) {
      const response = await respond(() => load(focusId))
      expect(response.headers.get('Location')).toBe('/programs/events/40')
    }
    state.changeable = []
  })
})
