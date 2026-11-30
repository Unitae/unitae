import { beforeEach, describe, expect, it, vi } from 'vitest'

// The editor's action gate (D38, D54): an intent adding a part or a service starts its schedule when the meeting holds
// none of that kind, which only « Gérer » or that kind's schedule template's responsible may (as « Ajouter un
// planning »); « Attribuer » alone fills an existing schedule, never starts or changes one. The real rights helpers run
// over a fake database; the per-person answers are faked here.

const { state } = vi.hoisted(() => ({
  state: {
    /** The meeting's schedules. */
    schedules: [] as { id: number; kind: string }[],
    /** Who the caller is: a template's responsible (fills, changes and starts its schedules), or « Attribuer » alone. */
    responsible: false,
    /** The schedules whose structure the caller may change, when a case names them (else all or none, by `responsible`). */
    changeable: null as number[] | null,
    /** Whether the caller may change the event itself (its kind's responsible, D54). */
    changesEvent: false,
    wrote: [] as string[],
  },
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, run: (db: unknown) => unknown) =>
    run({
      schedule: { findMany: () => Promise.resolve(state.schedules) },
      eventKindScheduleTemplate: {
        findFirst: ({ where }: { where: { scheduleTemplate: { kind: string } } }) =>
          Promise.resolve({ scheduleTemplateId: where.scheduleTemplate.kind === 'programme' ? 50 : 60 }),
      },
      // Item 80 is in duties schedule 8, item 70 in 7.
      item: {
        findFirst: ({ where }: { where: { id: number } }) =>
          Promise.resolve(where.id === 80 ? { scheduleId: 8 } : where.id === 70 ? { scheduleId: 7 } : null),
      },
    }),
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: () => Promise.resolve({ flash: vi.fn() }),
  commitSession: () => Promise.resolve(''),
}))
vi.mock('~/features/events/server/programme-event.queries', () => ({
  findProgrammeEvent: () => Promise.resolve({ id: 40, templateId: 3, name: 'Réunion', startDate: new Date() }),
}))
vi.mock('~/features/events/server/events-auth.server', () => ({
  resolveEventItem: (_db: unknown, posted: { itemId: string | null }) =>
    Promise.resolve(posted.itemId == null ? null : Number(posted.itemId)),
}))
vi.mock('~/features/events/server/schedule-rights.server', () => ({
  canChangeEvent: () => Promise.resolve(state.changesEvent),
  // « Attribuer » fills every schedule; a responsible theirs.
  canFillSchedule: () => Promise.resolve(true),
}))
vi.mock('~/features/events/server/schedule-changes.server', () => ({
  canChangeSchedule: () => Promise.resolve(state.responsible),
  changeableScheduleIds: (_db: unknown, _can: unknown, _user: number, ids: number[]) =>
    Promise.resolve(new Set(ids.filter(id => state.changeable?.includes(id) ?? state.responsible))),
}))
vi.mock('~/features/events/server/schedule-add.server', () => ({
  canAddSchedule: () => Promise.resolve(state.responsible),
}))
vi.mock('./_edit-event-intents.server', async importOriginal => ({
  ...(await importOriginal<typeof import('./_edit-event-intents.server')>()),
  handleEditIntent: (intent: string) => {
    state.wrote.push(intent)
    return Promise.resolve({ message: null })
  },
}))

const { Permission } = await import('~/shared/types/permission')
const { formRequest, respond, routeContext } = await import('~/tests/helpers/route-action')
const { action } = await import('./edit')

const post = (fields: Record<string, string>, permissions: Parameters<typeof routeContext>[0]) =>
  respond(() =>
    action({
      request: formRequest('https://unitae.example.test/programs/events/40/edit', fields),
      params: { eventId: '40' },
      context: routeContext(permissions),
    } as never),
  ).catch(() => null)

beforeEach(() => {
  state.wrote = []
  state.responsible = false
  state.changeable = null
  state.changesEvent = false
})

describe('the editor’s action gate', () => {
  it('takes the event’s own fields from whoever may change the event, on that right alone', async () => {
    state.changesEvent = true
    await post({ intent: 'update-event', name: 'Réunion' }, [])
    expect(state.wrote).toEqual(['update-event'])
    state.wrote = []
    state.changesEvent = false
    state.responsible = true
    await post({ intent: 'update-event', name: 'Réunion' }, [])
    expect(state.wrote).toEqual([])
  })

  it('refuses a part to whoever fills the programme but may not change it', async () => {
    state.schedules = [{ id: 1, kind: 'programme' }]
    await post({ intent: 'add-part', name: 'Discours' }, [Permission.CanAssignProgramParts])
    expect(state.wrote).toEqual([])
  })

  it('takes a part from whoever may change the programme, without the event’s right', async () => {
    state.schedules = [{ id: 1, kind: 'programme' }]
    state.responsible = true
    await post({ intent: 'add-part', name: 'Discours' }, [])
    expect(state.wrote).toEqual(['add-part'])
  })

  it('refuses a service of a duties schedule the caller may not change, beside one they may', async () => {
    state.schedules = [
      { id: 7, kind: 'duty' },
      { id: 8, kind: 'duty' },
    ]
    state.changeable = [7]
    await post({ intent: 'update-service', serviceItemId: '80', name: 'Sono' }, [])
    expect(state.wrote).toEqual([])
    await post({ intent: 'update-service', serviceItemId: '70', name: 'Sono' }, [])
    expect(state.wrote).toEqual(['update-service'])
  })
})

describe('the editor’s action, starting a schedule', () => {
  const cases = [
    { name: 'a meeting holding none', schedules: [] },
    { name: 'a meeting holding its programme only', schedules: [{ id: 1, kind: 'programme' }] },
  ]

  it.each(cases)('refuses « Attribuer » alone adding a service to $name', async ({ schedules }) => {
    state.schedules = schedules
    await post({ intent: 'add-service', name: 'Sono' }, [Permission.CanAssignProgramParts])
    expect(state.wrote).toEqual([])
  })

  it('refuses « Attribuer » alone adding a part to a meeting holding none', async () => {
    state.schedules = []
    await post({ intent: 'add-part', name: 'Discours' }, [Permission.CanAssignProgramParts])
    expect(state.wrote).toEqual([])
  })

  it.each(cases)('lets the template’s responsible add a service to $name', async ({ schedules }) => {
    state.schedules = schedules
    state.responsible = true
    await post({ intent: 'add-service', name: 'Sono' }, [])
    expect(state.wrote).toEqual(['add-service'])
  })

  it('lets the template’s responsible add a part to a meeting holding none', async () => {
    state.schedules = []
    state.responsible = true
    await post({ intent: 'add-part', name: 'Discours' }, [])
    expect(state.wrote).toEqual(['add-part'])
  })
})
