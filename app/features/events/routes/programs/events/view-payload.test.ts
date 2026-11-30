import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// What the event page sends: a draft schedule's items only to whoever may act on it, published ones to every reader
// (spec §5.3, D45). The rights are faked (their integration test owns them) to check what the page makes of them.

const currentAccountContext = Symbol('currentAccountContext')
const permissionsContext = Symbol('permissionsContext')
const congregationContext = Symbol('congregationContext')

// Its parts held in several rooms: none here (event-part-rooms.queries' own integration test reads them).
// Its answered questions (D15): event-level, shown to whoever opens the page.
vi.mock('~/features/events/server/kind-fields.queries', () => ({
  eventFactsOf: () => Promise.resolve([{ name: 'Lieu', type: 'text', value: 'Annexe' }]),
}))
vi.mock('~/features/events/server/event-part-rooms.queries', () => ({
  listEventPartRooms: () => Promise.resolve({ rooms: {}, joined: [] }),
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  currentAccountContext,
  permissionsContext,
  congregationContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) =>
    fn({
      member: { findMany: () => Promise.resolve([]) },
      schedule: { findMany: () => Promise.resolve(state.templates) },
    }),
}))

vi.mock('~/shared/infra/logger.server', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { default: logger, createLogger: () => logger }
})

const state = vi.hoisted(() => ({
  rights: { change: false, publish: false, part: false, service: false },
  statuses: { programme: 'draft', duty: 'published' },
  /** The schedules the reader may publish, and the programme's parts (none: a programme still to give). */
  mine: [2] as number[],
  parts: [{ id: 1, name: 'Discours' }] as { id: number; name: string }[],
  services: [{ id: 2, name: 'Sono' }] as { id: number; name: string }[],
  /** The schedules the reader may rename or delete. */
  changeable: [] as number[],
  /** A second duties schedule (3, « Visioconférence »), its own responsible's; and the duties schedules the reader fills. */
  secondDuties: null as string | null,
  fills: [] as number[],
  /** The meeting itself: a draft is work in progress, opened only by whoever may act on it. */
  eventStatus: 'released',
  /** The second duties schedule left unnamed, and the template each schedule was made from. */
  secondUnnamed: false,
  templates: [] as {
    id: number
    scheduleTemplateId: number | null
    scheduleTemplate: { name: string | null } | null
  }[],
}))

vi.mock('~/features/events/server/event-part-assignments.server', () => ({
  getEventProgramme: () =>
    Promise.resolve({
      id: 40,
      name: 'Réunion',
      status: state.eventStatus,
      templateId: 3,
      // A kind with parts to give: an empty programme waits for its own (programmeAwaits).
      template: {
        key: 'midweek-meeting',
        scheduleTemplates: [{ scheduleTemplate: { _count: { parts: 3, serviceParts: 1 } } }],
      },
      schedules: [
        {
          id: 1,
          kind: 'programme',
          status: state.statuses.programme,
          name: null,
          key: 'programme',
          // Made from the kind's template, with no responsible: the managers'.
          scheduleTemplate: { responsibleRoleId: null },
        },
        {
          id: 2,
          kind: 'duty',
          status: state.statuses.duty,
          name: 'Services',
          key: null,
          scheduleTemplate: { responsibleRoleId: 9 },
        },
        ...(state.secondDuties == null
          ? []
          : [
              {
                id: 3,
                kind: 'duty',
                status: state.secondDuties,
                name: state.secondUnnamed ? null : 'Visioconférence',
                key: null,
                scheduleTemplate: { responsibleRoleId: 10 },
              },
            ]),
      ],
      eventParts: state.parts,
      eventServiceParts: state.services,
    }),
}))

vi.mock('~/features/events/server/schedule-rights.server', () => ({
  canChangeEvent: () => Promise.resolve(state.rights.change),
  canDeleteEvent: () => Promise.resolve(false),
  canPublishEvent: () => Promise.resolve(state.rights.publish),
  // Named, a duties schedule is the reader's when it is in `fills` (when a case sets it); otherwise as the kind's right.
  canFillSchedule: (
    _db: unknown,
    _can: unknown,
    _user: number,
    _event: unknown,
    kind: 'part' | 'service',
    _congregationId: number,
    scheduleId?: number | null,
  ) =>
    Promise.resolve(
      scheduleId != null && state.fills.length > 0
        ? state.fills.includes(scheduleId)
        : kind === 'part'
          ? state.rights.part
          : state.rights.service,
    ),
}))

vi.mock('~/features/events/server/attendance.queries', () => ({ eventHasAttendance: () => Promise.resolve(false) }))
vi.mock('~/features/events/server/assignment-candidates.server', () => ({
  buildAssignmentCandidates: () => Promise.resolve({ partCandidates: {}, serviceCandidates: {} }),
}))
vi.mock('~/features/events/server/external-speakers.queries', () => ({
  listExternalSpeakerOptions: () => Promise.resolve([]),
}))
vi.mock('~/features/events/server/build-share-message.server', () => ({
  buildShareTextsForEvent: () => Promise.resolve({}),
  buildRoomShareTexts: () => Promise.resolve({}),
}))
vi.mock('~/features/display-board/index.server', () => ({ resolveProgrammeLink: () => Promise.resolve('/board') }))
// What « Tout publier » / « Tout retirer » offer is publishActionsFor's integration test; the page hands it on as is.
vi.mock('~/features/events/server/event-publishing.server', () => ({
  publishActionsFor: (_db: unknown, _can: unknown, _user: number, events: { id: number }[]) =>
    Promise.resolve(new Map(events.map(({ id }) => [id, { canRelease: true, canUnrelease: false }]))),
  // The duties (schedule 2) are the reader's to publish.
  publishableScheduleIds: () => Promise.resolve(new Set(state.mine)),
}))
vi.mock('~/shared/auth/permissions.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/permissions.server')>()),
  resolveEffectiveRoleIds: () => Promise.resolve([9]),
}))
// Who may rename or delete which is changeableScheduleIds' integration test: faked here.
vi.mock('~/features/events/server/schedule-changes.server', () => ({
  changeableScheduleIds: () => Promise.resolve(new Set<number>(state.changeable)),
}))
// What « Changer le type » offers is kindChangeOptions' integration test: none here.
vi.mock('~/features/events/server/event-kind-change.server', () => ({ kindChangeOptions: () => Promise.resolve([]) }))
// What « Ajouter un planning » offers is scheduleAddOptions' integration test: handed on as it comes.
vi.mock('~/features/events/server/schedule-add.server', () => ({
  scheduleAddOptions: () =>
    Promise.resolve({
      suggested: [{ id: 5, name: 'Nettoyage', kind: 'duty', usedBy: [] }],
      others: [],
      emptyKinds: [],
    }),
}))
// Who answers for each schedule is listScheduleResponsibles' integration test.
vi.mock('~/features/events/server/schedule-responsibles.queries', () => ({
  listScheduleResponsibles: (_db: unknown, roleIds: number[]) =>
    Promise.resolve(
      new Map(roleIds.map(roleId => [roleId, { role: { key: 'services', name: 'Services' }, holders: [] }])),
    ),
}))

const { loader } = await import('./view')

function readerContext() {
  return {
    get: (key: symbol) => {
      if (key === permissionsContext) return new Set([Permission.CanViewPrograms])
      if (key === congregationContext) return { timezone: 'Europe/Paris', locale: 'fr' }
      return { id: 1, congregationId: 1 }
    },
  }
}

async function load() {
  const context = {
    get: (key: symbol) => {
      if (key === permissionsContext) return new Set([Permission.CanViewPrograms])
      if (key === congregationContext) return { timezone: 'Europe/Paris', locale: 'fr' }
      return { id: 1, congregationId: 1 }
    },
  }
  const data = (await loader({ params: { eventId: '40' }, context } as never)) as {
    event: { eventParts: { id: number }[]; eventServiceParts: { id: number }[]; schedules: { kind: string }[] }
  }
  return {
    parts: data.event.eventParts.map(p => p.id),
    services: data.event.eventServiceParts.map(s => s.id),
    schedules: data.event.schedules.map(schedule => schedule.kind),
  }
}

beforeEach(() => {
  state.rights = { change: false, publish: false, part: false, service: false }
  state.statuses = { programme: 'draft', duty: 'published' }
  state.mine = [2]
  state.parts = [{ id: 1, name: 'Discours' }]
  state.services = [{ id: 2, name: 'Sono' }]
  state.changeable = []
  state.secondDuties = null
  state.fills = []
  state.eventStatus = 'released'
  state.secondUnnamed = false
  state.templates = []
})

// A meeting holding two duties schedules (one per template its type uses, user 2026-11-27), each its own
// responsible's: a draft reaches only whoever fills that one, with its services and no other's.
describe('the event page with two duties schedules', () => {
  it('sends a reader the draft duties schedule they fill, and nothing of the other', async () => {
    state.statuses = { programme: 'draft', duty: 'draft' }
    state.secondDuties = 'draft'
    state.fills = [3]
    state.services = [
      { id: 2, name: 'Sono', scheduleId: 2 },
      { id: 5, name: 'Zoom', scheduleId: 3 },
    ] as never
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { eventServiceParts: { id: number }[]; schedules: { id: number }[] }
      fillableSchedules: number[]
    }
    expect(data.event.schedules.map(schedule => schedule.id)).toEqual([3])
    expect(data.event.eventServiceParts.map(service => service.id)).toEqual([5])
    expect(data.fillableSchedules).toEqual([3])
  })

  // A meeting under preparation is a draft, when its duties responsibles need it most.
  it('opens a draft meeting to the responsible of one of its duties schedules', async () => {
    state.eventStatus = 'draft'
    state.statuses = { programme: 'draft', duty: 'draft' }
    state.secondDuties = 'draft'
    state.fills = [3]
    state.services = [
      { id: 2, name: 'Sono', scheduleId: 2 },
      { id: 5, name: 'Zoom', scheduleId: 3 },
    ] as never
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { schedules: { id: number }[] }
    }
    expect(data.event.schedules.map(schedule => schedule.id)).toEqual([3])
  })

  it('sends every reader both once published, each fillable only by its own responsible', async () => {
    state.secondDuties = 'published'
    state.fills = [2]
    state.services = [
      { id: 2, name: 'Sono', scheduleId: 2 },
      { id: 5, name: 'Zoom', scheduleId: 3 },
    ] as never
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { eventServiceParts: { id: number }[]; schedules: { id: number }[] }
      fillableSchedules: number[]
    }
    expect(data.event.schedules.map(schedule => schedule.id)).toEqual([2, 3])
    expect(data.event.eventServiceParts.map(service => service.id)).toEqual([2, 5])
    expect(data.fillableSchedules).toEqual([2])
  })
})

describe('a schedule without a name', () => {
  // Two unnamed duties schedules would both read « Services » (user, 2026-11-27).
  it('reads as its template’s name, and as none when the template has none', async () => {
    state.secondDuties = 'published'
    state.secondUnnamed = true
    state.templates = [
      { id: 2, scheduleTemplateId: 8, scheduleTemplate: { name: null } },
      { id: 3, scheduleTemplateId: 12, scheduleTemplate: { name: 'Nettoyage' } },
    ]
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { schedules: { id: number; name: string | null; templateId: number | null }[] }
    }
    expect(data.event.schedules.map(({ id, name, templateId }) => ({ id, name, templateId }))).toEqual([
      { id: 2, name: 'Services', templateId: 8 },
      { id: 3, name: 'Nettoyage', templateId: 12 },
    ])
  })
})

describe('the event page’s publishing', () => {
  it('offers what publishActionsFor offers for the reader’s schedules', async () => {
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      canRelease: boolean
      canUnrelease: boolean
    }
    expect({ release: data.canRelease, unrelease: data.canUnrelease }).toEqual({ release: true, unrelease: false })
  })
})

describe('each schedule’s section', () => {
  it('carries its responsible, whether the reader may publish it, and « Tout publier »’s count', async () => {
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { schedules: unknown[] }
      publishAll: unknown
    }
    expect(data.event.schedules).toEqual([
      {
        id: 2,
        kind: 'duty',
        // The template it was made from: none read here (the fake holds none).
        templateId: null,
        status: 'published',
        name: 'Services',
        responsible: { role: { key: 'services', name: 'Services' }, holders: [], youHoldIt: true },
        mayPublish: true,
        publishable: false,
        mayChange: false,
      },
    ])
    // Its one schedule of theirs is published: nothing left for them to publish.
    expect(data.publishAll).toEqual({ count: 0, everyone: false })
  })
})

describe('« Ajouter un planning »', () => {
  it('hands on what the reader may add, with the event’s kind its suggestions come from', async () => {
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      addSchedule: { options: { suggested: { id: number }[] }; eventKindName: string | null }
    }
    expect(data.addSchedule.options.suggested.map(option => option.id)).toEqual([5])
    expect(data.addSchedule).toHaveProperty('eventKindName')
  })
})

describe('the section’s « … »', () => {
  it('shows on the schedules the reader may change only', async () => {
    state.changeable = [2]
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { schedules: { id: number; mayChange: boolean }[] }
    }
    expect(data.event.schedules.map(schedule => [schedule.id, schedule.mayChange])).toEqual([[2, true]])
  })
})

describe('what the page offers to publish', () => {
  it('never offers a programme still to give, nor counts it in « Tout publier »', async () => {
    state.statuses = { programme: 'draft', duty: 'draft' }
    state.mine = [1, 2]
    state.parts = []
    state.rights = { change: false, publish: false, part: true, service: true }
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { schedules: { id: number; publishable: boolean }[] }
      publishAll: { count: number }
    }
    expect(data.event.schedules.map(schedule => [schedule.id, schedule.publishable])).toEqual([
      [1, false],
      [2, true],
    ])
    expect(data.publishAll.count).toBe(1)
  })
})

describe('what the page offers to publish, case by case', () => {
  const load2 = async () =>
    (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { schedules: { id: number; mayPublish: boolean; publishable: boolean; responsible: unknown }[] }
      publishAll: { count: number; everyone: boolean }
      awaitingProgramme: boolean
    }

  it('offers no publishing at all while the meeting awaits its programme', async () => {
    state.statuses = { programme: 'draft', duty: 'draft' }
    state.mine = [1, 2]
    state.parts = []
    state.services = []
    state.rights = { change: false, publish: false, part: true, service: true }
    const data = await load2()
    expect(data.awaitingProgramme).toBe(true)
    expect(data.event.schedules.map(schedule => schedule.publishable)).toEqual([false, false])
    expect(data.publishAll.count).toBe(0)
  })

  it('says « Tout publier » for « Publier », and nothing to publish on someone else’s or a published schedule', async () => {
    state.rights = { change: false, publish: false, part: true, service: true }
    const data = await load2()
    // The programme is not theirs; their duties are published already.
    expect(data.event.schedules.map(schedule => [schedule.id, schedule.mayPublish, schedule.publishable])).toEqual([
      [1, false, false],
      [2, true, false],
    ])
    expect(data.event.schedules[0]?.responsible).toBeNull()
    expect(data.publishAll).toEqual({ count: 0, everyone: false })
  })
})

describe('a duties responsible’s publishing', () => {
  it('publishes their own draft duties, the draft programme hidden from them', async () => {
    state.statuses = { programme: 'draft', duty: 'draft' }
    state.rights.service = true
    state.mine = [2]
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { schedules: { id: number; publishable: boolean }[] }
      publishAll: { count: number; everyone: boolean }
    }
    expect(data.event.schedules.map(schedule => [schedule.id, schedule.publishable])).toEqual([[2, true]])
    expect(data.publishAll).toEqual({ count: 1, everyone: false })
  })

  it('never offers their empty duties, whatever the programme they cannot see: none is published empty', async () => {
    state.statuses = { programme: 'draft', duty: 'draft' }
    state.rights.service = true
    state.mine = [2]
    state.services = []
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { schedules: { id: number; publishable: boolean }[] }
    }
    expect(data.event.schedules.map(schedule => [schedule.id, schedule.publishable])).toEqual([[2, false]])
  })
})

// The kind's responsible changes the meeting without seeing its draft programme (D45, D54): a programme hidden from
// them is not one still to come, to create, or a meeting to delete as empty.
describe('a meeting whose programme is hidden from the reader', () => {
  it('never says it awaits its programme, nor offers to create one', async () => {
    state.statuses = { programme: 'draft', duty: 'draft' }
    state.rights = { change: true, publish: false, part: false, service: false }
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      awaitingProgramme: boolean
      canCreateProgramme: boolean
      event: { schedules: unknown[] }
    }
    expect(data.event.schedules).toEqual([])
    expect(data.awaitingProgramme).toBe(false)
    expect(data.canCreateProgramme).toBe(false)
  })

  it('offers to create it once the meeting really has none', async () => {
    state.statuses = { programme: 'draft', duty: 'draft' }
    state.rights = { change: true, publish: false, part: false, service: false }
    state.parts = []
    state.services = []
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      awaitingProgramme: boolean
      canCreateProgramme: boolean
    }
    expect(data.awaitingProgramme).toBe(true)
    expect(data.canCreateProgramme).toBe(true)
  })
})

describe('the event page’s schedules', () => {
  it('sends a reader the published duties and nothing of the draft programme', async () => {
    expect(await load()).toEqual({ parts: [], services: [2], schedules: ['duty'] })
  })

  it('sends a reader everything once both are published', async () => {
    state.statuses.programme = 'published'
    expect(await load()).toMatchObject({ parts: [1], services: [2] })
  })

  it('sends the draft programme to whoever fills it, and the draft duties only to whoever fills those', async () => {
    state.statuses.duty = 'draft'
    state.rights.part = true
    expect(await load()).toEqual({ parts: [1], services: [], schedules: ['programme'] })
    state.rights = { change: false, publish: false, part: false, service: true }
    expect(await load()).toEqual({ parts: [], services: [2], schedules: ['duty'] })
  })

  it('sends every draft to whoever may publish the event', async () => {
    state.statuses.duty = 'draft'
    state.rights = { change: false, publish: true, part: false, service: false }
    expect(await load()).toMatchObject({ parts: [1], services: [2] })
  })

  // The kind's responsible changes the event, not its schedules (D45, D54).
  it('sends no draft to whoever may only change the event', async () => {
    state.statuses.duty = 'draft'
    state.rights = { change: true, publish: false, part: false, service: false }
    expect(await load()).toMatchObject({ parts: [], services: [] })
  })
})

describe('the event’s answered questions', () => {
  it('reach whoever opens the page, with the event', async () => {
    const data = (await loader({ params: { eventId: '40' }, context: readerContext() } as never)) as {
      event: { facts: unknown }
    }
    expect(data.event.facts).toEqual([{ name: 'Lieu', type: 'text', value: 'Annexe' }])
  })
})
