import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import { Permission } from '~/shared/types/permission'

// What the events list receives: drafts only for whoever may act on them, each event's actions by the rights that route
// checks, its schedules only those the reader sees, the absences only for whoever may reassign them and only before the
// event, and no template ids.

const currentAccountContext = Symbol('currentAccountContext')
const permissionsContext = Symbol('permissionsContext')
const congregationContext = Symbol('congregationContext')

vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext,
  permissionsContext,
  congregationContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) => fn({}),
}))

// Who reads, told apart by the queries below.
const reader = vi.hoisted(() => ({ prepares: false, memberId: 7, groupIds: [], roleIds: [] }))
vi.mock('~/features/events/server/event-visibility.server', () => ({
  eventViewerOf: () => Promise.resolve(reader),
}))

vi.mock('~/shared/infra/logger.server', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { default: logger, createLogger: () => logger }
})

const programme = (
  id: number,
  templateId: number | null,
  status: 'draft' | 'released',
  day: string,
  flagged: { parts: number; services: number },
) => ({
  id,
  name: `Programme ${id}`,
  startDate: new Date(`${day}T18:00:00Z`),
  endDate: new Date(`${day}T19:45:00Z`),
  status,
  templateId,
  kind: templateId == null ? null : { name: `Modèle ${templateId}`, color: '#3b82f6' },
  parts: { total: 7, filled: 5, flagged: flagged.parts },
  services: { total: 4, filled: 3, flagged: flagged.services },
  awaitingProgramme: id === 34,
})

// Each meeting's schedules, as scheduleSlotCounts reads them (its integration test): its programme and its services, of
// the meeting's status, and `extraDraft`'s second duties schedule, a draft, on the meetings it names.
const extraDraft = vi.hoisted(() => ({ events: [] as number[] }))
// What « has the congregation any programme » was asked (withDrafts), and whether the period holds any programme.
const period = vi.hoisted(() => ({
  empty: false,
  withDrafts: [] as boolean[],
  /** The instants the loader asked listProgrammes for. */
  asked: null as { from: Date; to: Date } | null,
  /** Lists meeting 35, which holds no schedule. */
  bare: false,
}))
const dutiesOf = (eventId: number) => eventId * 10 + 2
/** Each listed meeting's kind, as `programme` below makes them. */
const KIND_OF: Record<number, number | null> = { 30: 4, 31: 4, 32: 5, 33: null, 34: 4 }
// The kept workbooks: none, so no row offers the workbook link (its own tests read them).
vi.mock('~/features/workbook/server/workbook.queries', () => ({
  findWorkbookWeek: () => Promise.resolve(null),
  listKeptIssueWeekStarts: () => Promise.resolve([]),
  listWorkbookWeekStarts: () => Promise.resolve([]),
}))
// Which programmes the reader may change, for the workbook link: none here either (its own tests read them).
vi.mock('~/features/events/server/schedule-changes.server', () => ({
  changeableScheduleIds: async () => new Set<number>(),
}))
vi.mock('~/features/events/server/programme-list.queries', () => ({
  congregationHasProgrammes: (_db: unknown, _congregationId: number, options: { viewer: unknown }) => {
    expect(options.viewer).toBe(reader)
    return Promise.resolve(true)
  },
  scheduleSlotCounts: (_db: unknown, eventIds: number[]) =>
    Promise.resolve(
      new Map(
        eventIds.map(id => {
          if (id === 35) return [id, []]
          const status = [32, 33, 34].includes(id) ? 'draft' : 'published'
          const flagged = { 30: [1, 0], 31: [1, 1], 32: [1, 2] }[id] ?? [0, 0]
          return [
            id,
            [
              {
                id: id * 10 + 1,
                name: null,
                kind: 'programme',
                status,
                slots: { total: 7, filled: 5, flagged: flagged[0] },
                holder: null,
              },
              {
                id: dutiesOf(id),
                name: null,
                kind: 'duty',
                status,
                slots: { total: 4, filled: 3, flagged: flagged[1] },
                holder: null,
              },
              ...(extraDraft.events.includes(id)
                ? [
                    {
                      id: id * 10 + 3,
                      name: 'Nettoyage',
                      kind: 'duty',
                      status: 'draft',
                      slots: { total: 2, filled: 0, flagged: 0 },
                      holder: null,
                    },
                  ]
                : []),
            ],
          ]
        }),
      ),
    ),
  repeatedEventIds: (_db: unknown, ids: number[]) => Promise.resolve(new Set(ids.filter(id => id !== 33))),
  listKindChoices: (_db: unknown, _congregationId: number, viewer: unknown) => {
    expect(viewer).toBe(reader)
    return Promise.resolve([{ id: 4, name: 'Modèle 4', color: '#3b82f6' }])
  },
  // Read as the reader: an event that is not for them is not listed (listProgrammes' own test).
  listProgrammes: (_db: unknown, { viewer, from, to }: { viewer: unknown; from: Date; to: Date }) => {
    period.asked = { from, to }
    return Promise.resolve(
      period.empty || viewer !== reader
        ? []
        : [
            // Already held: nothing left to review on it.
            programme(30, 4, 'released', '2026-11-05', { parts: 1, services: 0 }),
            programme(31, 4, 'released', '2026-11-12', { parts: 1, services: 1 }),
            programme(32, 5, 'draft', '2026-11-15', { parts: 1, services: 2 }),
            programme(33, null, 'draft', '2026-11-19', { parts: 0, services: 0 }),
            // Created ahead by the recurring-events job, its programme still to come.
            programme(34, 4, 'draft', '2026-11-26', { parts: 0, services: 0 }),
            ...(period.bare ? [programme(35, 4, 'released', '2026-11-28', { parts: 0, services: 0 })] : []),
          ],
    )
  },
}))

// The rules by schedule are scheduleRightsFor's own integration test: faked here as they answer, from the kinds whose
// programme and whose duties the reader answers for (filling them; publishing one only when both are theirs) and
// the kinds whose own responsible they are (changing and deleting their events), to check what the page makes of
// them.
const responsibleFor = vi.hoisted(() => ({
  programme: [] as number[],
  service: [] as number[],
  /** Kinds whose own responsible the reader is. */
  kinds: [] as number[],
  /** Kinds whose meetings hold a duties schedule the reader answers for, beside one they do not (several per meeting). */
  someDuties: [] as number[],
}))
vi.mock('~/features/events/server/schedule-rights.server', () => ({
  // A schedule template's responsible may act on some draft (list.tsx's withDrafts).
  answersForASchedule: () =>
    Promise.resolve(
      responsibleFor.programme.length + responsibleFor.service.length + responsibleFor.someDuties.length > 0,
    ),
  scheduleRightsFor: (
    _db: unknown,
    can: (permission: string) => boolean,
    _userId: number,
    events: { id: number; templateId: number | null }[],
  ) => {
    const kindIds = responsibleFor.kinds
    const answers = (kinds: number[], templateId: number | null) => templateId != null && kinds.includes(templateId)
    const manages = can('can-manage-programs')
    const fills = manages || can('can-assign-program-parts')
    const rightsOf = new Map(
      events.map(({ id, templateId }) => {
        const programme = answers(responsibleFor.programme, templateId)
        const services = answers(responsibleFor.service, templateId)
        return [
          id,
          {
            canEdit: manages || answers(kindIds, templateId),
            canDelete: manages || answers(kindIds, templateId),
            canPublish: can('can-publish-programs') || (programme && services),
            canAssignParts: fills || programme,
            canAssignServices: fills || services,
            opensForDuties: fills || services || answers(responsibleFor.someDuties, templateId),
            fillsDuties: services || answers(responsibleFor.someDuties, templateId) ? [dutiesOf(id)] : [],
          },
        ]
      }),
    )
    return Promise.resolve({ rightsOf, kindIds })
  },
}))

// What « Tout publier » / « Tout retirer » offer is publishActionsFor's integration test: faked here from the event's
// status and the publish right the page hands it.
vi.mock('~/features/events/server/event-publishing.server', () => ({
  // The schedules the reader may publish: every one with « Publier », otherwise those of the kinds whose programme
  // and duties are both theirs, as scheduleRightsFor's fake publishes.
  publishableScheduleIds: (_db: unknown, can: (permission: string) => boolean, _userId: number, ids: number[]) =>
    Promise.resolve(
      new Set(
        ids
          .filter(
            id =>
              can('can-publish-programs') ||
              [responsibleFor.programme, responsibleFor.service].every(kinds => kinds.includes(KIND_OF[id] ?? -1)),
          )
          .flatMap(id => [id * 10 + 1, dutiesOf(id), id * 10 + 3]),
      ),
    ),
  publishActionsFor: (_db: unknown, can: (p: string) => boolean, _userId: number, events: { id: number }[]) =>
    Promise.resolve(
      new Map(
        events.map(({ id }) => {
          // A schedule of a draft meeting may be published by who may publish programmes; an event holding none offers nothing.
          const draft = [32, 33, 34].includes(id) && id !== 35
          const mayPublish = can('can-publish-programs') || responsibleFor.programme.includes(KIND_OF[id] ?? -1)
          return [id, { canRelease: mayPublish && draft, canUnrelease: mayPublish && !draft && id !== 35 }]
        }),
      ),
    ),
}))

const { loader, shouldRevalidate } = await import('./list')

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-09T10:00:00Z'))
})
afterAll(() => vi.useRealTimers())

async function load(
  permissions: Permission[],
  responsible: { programme?: number[]; service?: number[]; kinds?: number[]; someDuties?: number[] } = {},
  query = '',
) {
  responsibleFor.programme = responsible.programme ?? []
  responsibleFor.service = responsible.service ?? []
  responsibleFor.kinds = responsible.kinds ?? []
  responsibleFor.someDuties = responsible.someDuties ?? []
  const context = {
    get: (key: symbol) => {
      if (key === permissionsContext) return new Set([Permission.CanViewPrograms, ...permissions])
      if (key === congregationContext) return { timezone: 'Europe/Paris' }
      return { id: 1, congregationId: 1, firstname: 'Marc' }
    },
  }
  const request = new Request(`http://localhost/programs${query}`)
  return (await loader({ request, context, params: {} } as never)) as Exclude<
    Awaited<ReturnType<typeof loader>>,
    Response
  >
}

const rows = (data: Awaited<ReturnType<typeof load>>) =>
  data.programmes.map(row => [
    row.id,
    {
      edit: row.canEdit,
      delete: row.canDelete,
      publish: row.canRelease || row.canUnrelease,
      review: row.schedules.reduce((total, chip) => total + chip.absent, 0),
    },
  ])

/** The slots of the schedules of a kind the reader sees on a row. */
const slotsSeen = (row: ProgrammeRowData | undefined, kind: 'programme' | 'duty') =>
  (row?.schedules ?? [])
    .filter(chip => chip.kind === kind)
    .reduce((sum, chip) => ({ total: sum.total + chip.total, filled: sum.filled + chip.filled }), {
      total: 0,
      filled: 0,
    })

describe('/programs — what the list receives', () => {
  it('shows a reader of programmes the published ones only, with nothing to act on', async () => {
    const data = await load([])

    expect(rows(data)).toEqual([
      [30, { edit: false, delete: false, publish: false, review: 0 }],
      [31, { edit: false, delete: false, publish: false, review: 0 }],
      [32, { edit: false, delete: false, publish: false, review: 0 }],
      [33, { edit: false, delete: false, publish: false, review: 0 }],
      [34, { edit: false, delete: false, publish: false, review: 0 }],
    ])
    expect(data.canCreate).toBe(false)
  })

  // A reader is not counted what they cannot see.
  it('counts a reader the published schedules only, a draft second duties schedule left out', async () => {
    extraDraft.events = [31]
    try {
      const reader = await load([])
      const manager = await load([Permission.CanManagePrograms])
      const services = (data: typeof reader) =>
        slotsSeen(
          data.programmes.find(row => row.id === 31),
          'duty',
        )
      expect(services(reader)).toEqual({ total: 4, filled: 3 })
      expect(services(manager)).toEqual({ total: 6, filled: 3 })
    } finally {
      extraDraft.events = []
    }
  })

  it('gives the programme manager every programme and what to review on those still ahead', async () => {
    const data = await load([
      Permission.CanManagePrograms,
      Permission.CanPublishPrograms,
      Permission.CanAssignProgramParts,
    ])

    expect(rows(data)).toEqual([
      [30, { edit: true, delete: true, publish: true, review: 0 }],
      [31, { edit: true, delete: true, publish: true, review: 2 }],
      [32, { edit: true, delete: true, publish: true, review: 3 }],
      [33, { edit: true, delete: true, publish: true, review: 0 }],
      [34, { edit: true, delete: true, publish: true, review: 0 }],
    ])
    expect(data.canCreate).toBe(true)
    expect(data.programmes.filter(row => row.awaitingProgramme).map(row => row.id)).toEqual([34])
  })

  // A schedule's responsible fills and publishes, never changes or deletes the meeting.
  it('gives a schedules’ responsible what to publish and review, and no meeting to change', async () => {
    const data = await load([], { programme: [4], service: [4, 5] })

    expect(rows(data)).toEqual([
      [30, { edit: false, delete: false, publish: true, review: 0 }],
      [31, { edit: false, delete: false, publish: true, review: 2 }],
      [32, { edit: false, delete: false, publish: false, review: 2 }],
      [33, { edit: false, delete: false, publish: false, review: 0 }],
      [34, { edit: false, delete: false, publish: true, review: 0 }],
    ])
    expect(data.canCreate).toBe(false)
  })

  // The kind's own responsible changes and deletes its meetings, creates others, and publishes or reviews none.
  it('gives a kind’s responsible its meetings to change and delete, and nothing to publish or review', async () => {
    const data = await load([], { kinds: [4] })

    // Its kind's meetings change and delete (30, 31, 34, the empty one included); another kind's (32, 33) are listed to
    // read, with nothing to change (every event the reader may see).
    expect(rows(data)).toEqual([
      [30, { edit: true, delete: true, publish: false, review: 0 }],
      [31, { edit: true, delete: true, publish: false, review: 0 }],
      [32, { edit: false, delete: false, publish: false, review: 0 }],
      [33, { edit: false, delete: false, publish: false, review: 0 }],
      [34, { edit: true, delete: true, publish: false, review: 0 }],
    ])
    expect(data.canCreate).toBe(true)
  })

  // A meeting holding two duties schedules: the responsible of one opens its draft, under preparation, from the list,
  // with the absences on the schedule they fill (2), none on the programme they cannot reassign (1).
  it('lists a draft to the responsible of one of its duties schedules, with only their own absences', async () => {
    const data = await load([], { someDuties: [5] })

    expect(rows(data)).toEqual([
      [30, { edit: false, delete: false, publish: false, review: 0 }],
      [31, { edit: false, delete: false, publish: false, review: 0 }],
      [32, { edit: false, delete: false, publish: false, review: 2 }],
      [33, { edit: false, delete: false, publish: false, review: 0 }],
      [34, { edit: false, delete: false, publish: false, review: 0 }],
    ])
  })

  // The parts side: a draft programme hidden from whoever answers only for a duties schedule of the meeting.
  it('counts a duties schedule’s responsible its services on a draft, and none of the programme they cannot see', async () => {
    const data = await load([], { someDuties: [5] })
    const row = data.programmes.find(each => each.id === 32)
    expect({ parts: slotsSeen(row, 'programme'), services: slotsSeen(row, 'duty') }).toEqual({
      parts: { total: 0, filled: 0 },
      services: { total: 4, filled: 3 },
    })
  })

  it('lets someone who may only publish select every programme to publish it, with nothing to review', async () => {
    const data = await load([Permission.CanPublishPrograms])

    expect(rows(data).map(([id, row]) => [id, row])).toEqual([
      [30, { edit: false, delete: false, publish: true, review: 0 }],
      [31, { edit: false, delete: false, publish: true, review: 0 }],
      [32, { edit: false, delete: false, publish: true, review: 0 }],
      [33, { edit: false, delete: false, publish: true, review: 0 }],
      [34, { edit: false, delete: false, publish: true, review: 0 }],
    ])
    expect(data.canCreate).toBe(false)
  })

  it('sends the row’s own fields, its kind by id, and whose filter the browser remembers', async () => {
    const data = await load([Permission.CanManagePrograms])

    expect(JSON.stringify(data)).not.toContain('templateId')
    expect(data.memoryKey).toBe('1:1')
    expect(data.programmes[0]).toMatchObject({
      kind: { id: 4, name: 'Modèle 4', color: '#3b82f6' },
      repeated: true,
      schedules: [{ kind: 'programme', total: 7, filled: 5 }, { kind: 'duty' }],
    })
  })

  it('reads « À venir » from today to the end of the eighth week by default', async () => {
    const data = await load([])

    expect(data.window).toMatchObject({ view: 'upcoming', period: { from: '2026-11-09', to: '2027-01-03' } })
    expect(data.kinds).toEqual([{ id: 4, name: 'Modèle 4', color: '#3b82f6' }])
  })

  // « À préparer » holds what this reader can prepare: the drafts and open slots of their schedules, ahead.
  it('marks what each reader may prepare, and nothing over', async () => {
    const prepared = (data: Awaited<ReturnType<typeof load>>) =>
      data.programmes.filter(row => row.toPrepare).map(row => row.id)

    expect(prepared(await load([Permission.CanManagePrograms, Permission.CanPublishPrograms]))).toEqual([
      31, 32, 33, 34,
    ])
    expect(prepared(await load([]))).toEqual([])
    expect((await load([])).programmes.map(row => [row.id, row.over])).toEqual([
      [30, true],
      [31, false],
      [32, false],
      [33, false],
      [34, false],
    ])
  })

  // « À préparer » only for who can prepare something: filling or publishing some schedule.
  it('offers « À préparer » only to who can prepare something, and reads « À venir » for the others', async () => {
    const reader = await load([], {}, '?view=prepare')
    expect({ view: reader.window.view, canPrepare: reader.canPrepare }).toEqual({ view: 'upcoming', canPrepare: false })
    expect((await load([], { kinds: [4] })).canPrepare).toBe(false)
    expect((await load([Permission.CanAssignProgramParts])).canPrepare).toBe(true)
    expect((await load([Permission.CanPublishPrograms])).canPrepare).toBe(true)
    expect((await load([], { service: [5] }, '?view=prepare')).window.view).toBe('prepare')
  })

  // The days are the congregation's: from its midnight today to its last instant on the eighth Sunday.
  it('asks for the window in the congregation’s zone', async () => {
    await load([])
    expect(period.asked).toEqual({
      from: new Date('2026-11-08T23:00:00.000Z'),
      to: new Date('2027-01-03T22:59:59.999Z'),
    })

    // Across the change to summer time, the last day ends an hour earlier in UTC.
    const data = await load([], {}, '?from=2027-03-01&to=2027-03-31')
    expect(data.window.dates).toEqual({ from: '2027-03-01', to: '2027-03-31' })
    expect(period.asked).toEqual({
      from: new Date('2027-02-28T23:00:00.000Z'),
      to: new Date('2027-03-31T21:59:59.999Z'),
    })
  })

  it('reads today in the congregation’s zone: past midnight in Paris, still yesterday in UTC', async () => {
    vi.setSystemTime(new Date('2026-11-08T23:30:00Z'))
    try {
      expect((await load([])).window.period.from).toBe('2026-11-09')
    } finally {
      vi.setSystemTime(new Date('2026-11-09T10:00:00Z'))
    }
  })

  // « Ajouter un planning »: on a meeting holding no schedule, for « Gérer » or a schedule template's responsible.
  it('offers to add a schedule to a meeting holding none, to who may add one', async () => {
    period.bare = true
    try {
      const adds = async (permissions: Permission[], responsible = {}) =>
        (await load(permissions, responsible)).programmes.find(row => row.id === 35)?.canAddSchedule
      expect(await adds([Permission.CanManagePrograms])).toBe(true)
      expect(await adds([], { service: [5] })).toBe(true)
      expect(await adds([], { kinds: [4] })).toBe(false)
      expect(await adds([])).toBe(false)
    } finally {
      period.bare = false
    }
  })

  // « Attribuer » alone fills every schedule and publishes none: a full draft waits on someone else.
  it('gives someone who may only assign the slots to fill, never a draft to publish', async () => {
    const data = await load([Permission.CanAssignProgramParts])

    expect(rows(data)).toEqual([
      [30, { edit: false, delete: false, publish: false, review: 0 }],
      [31, { edit: false, delete: false, publish: false, review: 2 }],
      [32, { edit: false, delete: false, publish: false, review: 3 }],
      [33, { edit: false, delete: false, publish: false, review: 0 }],
      [34, { edit: false, delete: false, publish: false, review: 0 }],
    ])
    // Every row has open slots (5 of 7) but the held one.
    expect(data.programmes.filter(row => row.toPrepare).map(row => row.id)).toEqual([31, 32, 33, 34])
  })
})

describe('/programs — when the page reads the list again', () => {
  const asks = (current: string, next: string, extra: Record<string, unknown> = {}) =>
    shouldRevalidate({
      currentUrl: new URL(`http://localhost/programs${current}`),
      nextUrl: new URL(`http://localhost/programs${next}`),
      defaultShouldRevalidate: true,
      ...extra,
    } as never)

  it('reads it again for another view, more weeks or other dates, and the old « À préparer » address left', () => {
    expect(asks('', '?view=past')).toBe(true)
    expect(asks('', '?weeks=16')).toBe(true)
    expect(asks('', '?from=2027-01-01')).toBe(true)
    expect(asks('?hasConflicts=true', '')).toBe(true)
  })

  it('narrows in the page for the search and the types', () => {
    expect(asks('', '?q=week')).toBe(false)
    expect(asks('', '?type=4')).toBe(false)
  })

  it('reads it again after a bulk action, never after asking what « Publier » would do', () => {
    expect(asks('', '', { formMethod: 'POST', formAction: '/programs/bulk-release' })).toBe(true)
    expect(asks('', '', { formMethod: 'POST', formAction: '/programs/bulk-release-preview' })).toBe(false)
  })
})
