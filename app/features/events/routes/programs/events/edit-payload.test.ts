import { describe, expect, it, vi } from 'vitest'

// What the event editor sends (D38, D45, D54): « Modifier la réunion » changes the event's own fields and gets no item
// of any schedule, whose drafts its kind's responsible may not see; « Modifier le planning » gets its schedule's items
// alone, for whoever may change that schedule. The rights are faked (their integration tests own them).

const currentAccountContext = Symbol('currentAccountContext')
const permissionsContext = Symbol('permissionsContext')
const congregationContext = Symbol('congregationContext')

const state = vi.hoisted(() => ({ changesEvent: true, changeable: [] as number[] }))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  currentAccountContext,
  permissionsContext,
  congregationContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) => fn({}),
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
        { id: 22, name: 'Estrade', scheduleId: null },
        { id: 31, name: 'Hôte', scheduleId: 3 },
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

const { loadEditor } = await import('./edit')
const { respond } = await import('~/tests/helpers/route-action')

const context = {
  get: (key: symbol) =>
    key === currentAccountContext
      ? { id: 7, congregationId: 1 }
      : key === permissionsContext
        ? new Set()
        : { timezone: 'Europe/Paris' },
} as never

type Editor = { event: { eventParts: { id: number }[]; eventServiceParts: { id: number }[] } }
const items = (data: unknown) => {
  const { event } = data as Editor
  return { parts: event.eventParts.map(part => part.id), services: event.eventServiceParts.map(each => each.id) }
}
const load = (focusId: number | null) => loadEditor({ params: { eventId: '40' }, context } as never, focusId)

describe('the event editor', () => {
  it('sends « Modifier la réunion » no item of any schedule', async () => {
    expect(items(await load(null))).toEqual({ parts: [], services: [] })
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
      expect(items(await load(1))).toEqual({ parts: [11], services: [] })
      expect(items(await load(2))).toEqual({ parts: [], services: [21, 22] })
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
