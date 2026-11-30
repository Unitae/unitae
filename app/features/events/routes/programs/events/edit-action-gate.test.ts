import { beforeEach, describe, expect, it, vi } from 'vitest'

// The editor's action gate (D38, D54): an intent writing items asks for filling and changing their schedule, never the
// event's right; one starting a schedule (none of its kind yet) asks what « Ajouter un planning » asks of the schedule
// template its kind would make it from (« Gérer » or that template's responsible), never « Attribuer » alone. The real
// rights helpers run over a fake database; the per-person answers are faked here.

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
    /** The schedule template the kind would start each sort from, or none; and the ones the caller may start. */
    link: { programme: 50, duty: 60 } as { programme: number; duty: number } | null,
    addable: null as number[] | null,
    wrote: [] as string[],
  },
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, run: (db: unknown) => unknown) =>
    run({
      schedule: { findMany: () => Promise.resolve(state.schedules) },
      // The meeting's kind (3) starts each sort from its template; another kind's never answers.
      eventKindScheduleTemplate: {
        findFirst: ({ where }: { where: { eventKindId: number; scheduleTemplate: { kind: 'programme' | 'duty' } } }) =>
          Promise.resolve(
            state.link == null || where.eventKindId !== 3
              ? null
              : { scheduleTemplateId: state.link[where.scheduleTemplate.kind] },
          ),
      },
      // Item 80 is in duties schedule 8, item 70 in 7.
      item: {
        findFirst: ({ where }: { where: { id: number } }) =>
          Promise.resolve(
            where.id === 80 ? { scheduleId: 8, eventId: 40 } : where.id === 70 ? { scheduleId: 7, eventId: 40 } : null,
          ),
      },
    }),
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: () => Promise.resolve({ flash: vi.fn() }),
  commitSession: () => Promise.resolve(''),
}))
vi.mock('~/features/events/server/programme-event.queries', () => ({
  findProgrammeEvent: () => Promise.resolve({ id: 40, templateId: 3, name: 'Réunion', startDate: new Date() }),
  eventKindCounts: () => Promise.resolve(false),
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
  // Answered by template id when a case names them: which template the kind would start from matters.
  canAddSchedule: (_db: unknown, _can: unknown, _user: number, source: { scheduleTemplateId: number }) =>
    Promise.resolve(state.addable?.includes(source.scheduleTemplateId) ?? state.responsible),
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

type Rights = Parameters<typeof routeContext>[0]
const run = (fields: Record<string, string>, permissions: Rights) =>
  action({
    request: formRequest('https://unitae.example.test/programs/events/40/edit', fields),
    params: { eventId: '40' },
    context: routeContext(permissions),
  } as never)

/** Refused: sent back to the programmes, nothing written. */
async function refused(fields: Record<string, string>, permissions: Rights = []) {
  const response = await respond(() => run(fields, permissions))
  expect(response.headers.get('Location')).toBe('/programs')
  expect(state.wrote).toEqual([])
}

/** Taken: the intent written, the editor's answer returned. */
async function taken(fields: Record<string, string>, permissions: Rights = []) {
  expect(await run(fields, permissions)).toMatchObject({ data: { ok: true } })
  expect(state.wrote).toEqual([fields.intent])
  state.wrote = []
}

beforeEach(() => {
  state.wrote = []
  state.responsible = false
  state.changeable = null
  state.changesEvent = false
  state.link = { programme: 50, duty: 60 }
  state.addable = null
})

describe('the editor’s action gate', () => {
  it('takes the event’s own fields from whoever may change the event, on that right alone', async () => {
    state.changesEvent = true
    await taken({ intent: 'update-event', name: 'Réunion' })
    state.changesEvent = false
    state.responsible = true
    await refused({ intent: 'update-event', name: 'Réunion' })
  })

  // An unknown intent writes no item, so it asks for the event's right like the event's own fields.
  it('refuses an intent it does not know to whoever may not change the event', async () => {
    state.responsible = true
    await refused({ intent: 'reorder-everything' })
  })

  // The event's right never stands in for the schedule's (D54): the kind's responsible here may change the meeting.
  it('refuses a part to whoever fills the programme but may not change it, even changing the meeting', async () => {
    state.schedules = [{ id: 1, kind: 'programme' }]
    state.changesEvent = true
    await refused({ intent: 'add-part', name: 'Discours' }, [Permission.CanAssignProgramParts])
  })

  it('takes a part from whoever may change the programme, without the event’s right', async () => {
    state.schedules = [{ id: 1, kind: 'programme' }]
    state.responsible = true
    await taken({ intent: 'add-part', name: 'Discours' })
  })

  it('refuses deleting a service to whoever fills it but may not change it, even changing the meeting', async () => {
    state.schedules = [{ id: 7, kind: 'duty' }]
    state.changesEvent = true
    await refused({ intent: 'delete-service', serviceItemId: '70' }, [Permission.CanAssignProgramParts])
  })

  it('refuses a service of a duties schedule the caller may not change, beside one they may', async () => {
    state.schedules = [
      { id: 7, kind: 'duty' },
      { id: 8, kind: 'duty' },
    ]
    state.changeable = [7]
    await refused({ intent: 'update-service', serviceItemId: '80', name: 'Sono' })
    await taken({ intent: 'update-service', serviceItemId: '70', name: 'Sono' })
  })

  it('refuses a service added to a duties schedule that is not the meeting’s', async () => {
    state.schedules = [{ id: 7, kind: 'duty' }]
    state.responsible = true
    await refused({ intent: 'add-service', scheduleId: '99', name: 'Sono' })
    await taken({ intent: 'add-service', scheduleId: '7', name: 'Sono' })
  })
})

describe('the editor’s action, starting a schedule', () => {
  const cases = [
    { name: 'a meeting holding none', schedules: [] },
    { name: 'a meeting holding its programme only', schedules: [{ id: 1, kind: 'programme' }] },
  ]

  it.each(cases)('refuses « Attribuer » alone adding a service to $name, even changing it', async ({ schedules }) => {
    state.schedules = schedules
    state.changesEvent = true
    await refused({ intent: 'add-service', name: 'Sono' }, [Permission.CanAssignProgramParts])
  })

  it('refuses « Attribuer » alone adding a part to a meeting holding none, even changing it', async () => {
    state.schedules = []
    state.changesEvent = true
    await refused({ intent: 'add-part', name: 'Discours' }, [Permission.CanAssignProgramParts])
  })

  it.each(cases)('lets the template’s responsible add a service to $name', async ({ schedules }) => {
    state.schedules = schedules
    state.responsible = true
    await taken({ intent: 'add-service', name: 'Sono' })
  })

  it('lets the template’s responsible add a part to a meeting holding none', async () => {
    state.schedules = []
    state.responsible = true
    await taken({ intent: 'add-part', name: 'Discours' })
  })

  it('asks for the template of that sort its kind starts with', async () => {
    state.schedules = []
    state.addable = [60]
    await taken({ intent: 'add-service', name: 'Sono' })
    await refused({ intent: 'add-part', name: 'Discours' })
  })

  // No schedule template of that sort on its kind: the schedule would be made without one, the managers' alone (D47).
  it('leaves starting one with no template of its sort to « Gérer »', async () => {
    state.schedules = []
    state.link = null
    await refused({ intent: 'add-service', name: 'Sono' }, [Permission.CanAssignProgramParts])
    await taken({ intent: 'add-service', name: 'Sono' }, [Permission.CanManagePrograms])
  })
})
