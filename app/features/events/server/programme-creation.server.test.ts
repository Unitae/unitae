import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { dayOf } from '~/shared/utils/calendar-day'

// Schedules are written beside the items (the schedules' expand step); their own tests cover them.
// Everyone, for a kind and its repetitions: who they are for has its own tests (audience-copies.integration.test.ts).
vi.mock('~/features/events/server/event-audience.server', () => ({
  newAudience: () => Promise.resolve({ audience: { restricted: false, groups: [], roles: [], members: [] } }),
  writeAudience: () => Promise.resolve(),
  audienceRefusalMessage: (refused: string) => refused,
}))
vi.mock('~/features/events/server/schedules.server', () => ({
  attachEventItems: vi.fn(),
  deleteEventSchedules: vi.fn(),
  eventScheduleId: vi.fn(),
  eventScheduleOfTemplate: vi.fn(),
  eventSchedulesOf: vi.fn(),
}))
vi.mock('~/features/events/server/schedule-templates.server', () => ({
  deleteTemplateScheduleTemplates: vi.fn(),
  syncTemplateScheduleTemplates: vi.fn(),
}))

vi.mock('~/shared/domain/audit.server', () => ({
  AuditAction: { EventCreated: 'event.created', EventDeleted: 'event.deleted' },
  auditInTransaction: vi.fn().mockResolvedValue({}),
}))

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    eventTemplate: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    event: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      createMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    item: { create: vi.fn() },
    schedule: { count: vi.fn().mockResolvedValue(0) },
    templatePartRoom: { findMany: vi.fn() },
    itemAllowedRole: { createMany: vi.fn() },
    templateItem: { findMany: vi.fn() },
    recurrenceRule: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  },
}))

const { eventScheduleId, eventScheduleOfTemplate, eventSchedulesOf } = await import(
  '~/features/events/server/schedules.server'
)
const { createProgrammeOnDay, ProgrammeExistsError } = await import('./programme-creation.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')
const { auditInTransaction } = await import('~/shared/domain/audit.server')

const { NotFoundError, ValidationError } = await import('~/shared/errors/app-error.server')

const MARTINIQUE = 'America/Martinique'
const CTX = { congregationId: 7, timezone: MARTINIQUE, actorId: 42 }
// Each kind of item lands in its event's schedule; the ids are sentinels, told apart from the item ids.
const PROGRAMME_SCHEDULE = 500
const DUTY_SCHEDULE = 600

// A kind's own hours are no longer read (D77): an older one's, here, on purpose unlike its repetition's.
const MIDWEEK = {
  id: 270,
  key: 'midweek-meeting',
  name: 'Réunion de semaine',
  weekDay: 4,
  startTime: '06:00',
  endTime: '07:00',
  parts: [],
  serviceParts: [],
}
const THURSDAYS = {
  id: 9,
  eventKindId: 270,
  weekDay: 4,
  startTime: '19:00',
  endTime: '20:45',
  validFrom: '2020-01-01',
  validUntil: null,
}
const WEEKEND = {
  ...MIDWEEK,
  id: 271,
  key: 'weekend-meeting',
  name: 'Réunion du week-end',
  weekDay: 0,
  startTime: '10:00',
}

interface CreatedEvent {
  name: string
  templateId: number
  startDate: Date
  endDate: Date
  createdById: number
  congregationId: number
}

/** Records what reaches `event.create`, and answers with ids from 100. */
function recordEvents(): CreatedEvent[] {
  const events: CreatedEvent[] = []
  vi.mocked(db.event.create).mockImplementation((({ data }: { data: CreatedEvent }) => {
    events.push(data)
    return Promise.resolve({ id: 99 + events.length, ...data })
  }) as never)
  return events
}

function hour(date: Date | undefined): string | undefined {
  return date?.toLocaleTimeString('en-GB', { timeZone: MARTINIQUE, hour: '2-digit', minute: '2-digit' })
}

beforeEach(() => {
  vi.resetAllMocks()
  // createEmptyMeetings counts what it created.
  vi.mocked(db.event.createMany).mockResolvedValue({ count: 1 })
  vi.mocked(db.event.findMany).mockResolvedValue([] as never)
  vi.mocked(db.event.findFirst).mockResolvedValue(null as never)
  // A template's services go into a duties schedule of its own (user, 2026-11-27): one here.
  vi.mocked(eventScheduleId).mockResolvedValue(DUTY_SCHEDULE)
  vi.mocked(eventScheduleOfTemplate).mockResolvedValue(DUTY_SCHEDULE)
  vi.mocked(eventSchedulesOf).mockImplementation(async (_db, _eventId, kinds) => ({
    programme: kinds.includes('programme') ? PROGRAMME_SCHEDULE : null,
    duty: kinds.includes('duty') ? DUTY_SCHEDULE : null,
  }))
  // A part is item 700, a service item 800.
  vi.mocked(db.item.create).mockImplementation((({ data }: { data: { scheduleId: number } }) =>
    Promise.resolve({ id: data.scheduleId === DUTY_SCHEDULE ? 800 : 700 })) as never)
  vi.mocked(db.templateItem.findMany).mockResolvedValue([] as never)
  vi.mocked(db.templatePartRoom.findMany).mockResolvedValue([] as never)
  vi.mocked(db.recurrenceRule.findMany).mockResolvedValue([THURSDAYS] as never)
})

/** The data of the items created in one schedule, in creation order. */
function itemsCreatedIn(scheduleId: number) {
  return vi
    .mocked(db.item.create)
    .mock.calls.map(([arg]) => (arg as { data: { scheduleId: number } }).data)
    .filter(data => data.scheduleId === scheduleId)
}

const WITH_PART = {
  ...MIDWEEK,
  parts: [
    {
      id: 11,
      name: 'Discours',
      section: '',
      track: '',
      trackOrder: null,
      order: 1,
      durationMin: 10,
      allowExternalSpeaker: false,
      speakerLabel: null,
      readerLabel: null,
      presetId: null,
      allowedRoles: [],
    },
  ],
}
const BARE = {
  createdById: null,
  origin: 'job',
  attendance: null,
  changedOnce: false,
  contentChangedAt: null,
  _count: { items: 0 },
}

type LegacyRow = {
  id: number
  name: string
  section?: string
  track?: string
  trackOrder?: number | null
  order: number
  durationMin?: number | null
  allowExternalSpeaker?: boolean
  speakerLabel?: string | null
  readerLabel?: string | null
  presetId?: number | null
  allowedRoles: { roleId: number; asKind?: string }[]
  key?: string
}
/**
 * A kind as the read gives it (plan 9e): its schedule templates, a programme one holding its parts and a duties one its
 * duties, each item carrying its own id (the parts 10000 plus the old row's id, the duties 20000 plus it), the slot of
 * each allowed role (speaker « main », reader « second », a duty « main »).
 */
function asKind(
  kind: { id: number; parts?: LegacyRow[]; serviceParts?: LegacyRow[]; [field: string]: unknown } | null,
) {
  if (kind == null) return null
  const { parts = [], serviceParts = [], ...rest } = kind
  const base = {
    section: '',
    track: '',
    trackOrder: null,
    durationMin: null,
    allowExternalSpeaker: false,
    speakerLabel: null,
    readerLabel: null,
    key: null,
    allowsGroup: false,
    allowsText: false,
    presetId: null,
  }
  const item = (row: LegacyRow, sort: 'programme' | 'duty') => ({
    ...base,
    ...row,
    id: row.id + (sort === 'duty' ? 20000 : 10000),
    key: sort === 'duty' ? ((row as { key?: string }).key ?? `duty-${row.id}`) : null,
    scheduleTemplateId: sort === 'duty' ? 6000 + kind.id : 5000 + kind.id,
    scheduleTemplate: { kind: sort },
    presetId: row.presetId ?? null,
    allowedRoles: row.allowedRoles.map(role => ({
      roleId: role.roleId,
      slot: role.asKind === 'reader' ? 'second' : 'main',
    })),
  })
  const link = (sort: 'programme' | 'duty', rows: LegacyRow[]) => ({
    scheduleTemplate: {
      id: sort === 'duty' ? 6000 + kind.id : 5000 + kind.id,
      name: sort === 'duty' ? null : `${kind.name ?? ''}`,
      kind: sort,
      _count: { items: rows.length },
      items: rows.map(row => item(row, sort)),
    },
  })
  return {
    ...rest,
    scheduleTemplates: [
      ...(parts.length > 0 ? [link('programme', parts)] : []),
      ...(serviceParts.length > 0 ? [link('duty', serviceParts)] : []),
    ],
  } as never
}

describe('createProgrammeOnDay', () => {
  it('creates the programme on that day at its repetition’s hours, in the congregation zone', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))
    const events = recordEvents()

    const result = await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-23' }, CTX)

    expect(result).toEqual({ id: 100, templateId: 270, day: '2027-03-23' })
    expect(dayOf(events[0]?.startDate ?? new Date(0), MARTINIQUE)).toBe('2027-03-23')
    expect(hour(events[0]?.startDate)).toBe('19:00')
  })

  it('creates one of a kind that never came back from 19:00 to 21:00', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind({ ...MIDWEEK, key: 'memorial' } as never))
    vi.mocked(db.recurrenceRule.findMany).mockResolvedValue([] as never)
    const events = recordEvents()

    await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-23' }, CTX)

    expect([hour(events[0]?.startDate), hour(events[0]?.endDate)]).toEqual(['19:00', '21:00'])
  })

  it('creates a regular meeting on another day than its own, for a week it moves', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))
    const events = recordEvents()

    await createProgrammeOnDay(db, { templateId: 270, day: '2027-01-19' }, CTX)

    expect(dayOf(events[0]?.startDate ?? new Date(0), MARTINIQUE)).toBe('2027-01-19')
  })

  // The form gives any kind its own hours or last day, prefilled (user, 2026-12-02).
  it('creates the event at the hours given instead', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))
    const events = recordEvents()

    await createProgrammeOnDay(db, { templateId: 270, day: '2027-01-21', startTime: '18:00', endTime: '19:30' }, CTX)

    expect(hour(events[0]?.startDate)).toBe('18:00')
    expect(hour(events[0]?.endDate)).toBe('19:30')
  })

  it('refuses hours that end before they start, naming the field, and creates nothing', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))
    recordEvents()

    const refusal = await createProgrammeOnDay(
      db,
      { templateId: 270, day: '2027-01-21', startTime: '19:30', endTime: '19:00' },
      CTX,
    ).catch(error => error)

    expect(refusal).toBeInstanceOf(ValidationError)
    expect(refusal.field).toBe('endTime')
    expect(db.event.create).not.toHaveBeenCalled()
  })

  it('refuses hours that are not a time', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))

    const refusal = await createProgrammeOnDay(
      db,
      { templateId: 270, day: '2027-01-21', startTime: '7pm', endTime: '19:00' },
      CTX,
    ).catch(error => error)

    expect(refusal).toMatchObject({ field: 'startTime' })
  })

  it('runs a whole-days kind to the last day given, beyond its own length', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({ ...MIDWEEK, wholeDays: true, durationDays: 7 } as never),
    )
    const events = recordEvents()

    await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-01', lastDay: '2027-03-10' }, CTX)

    expect(dayOf(events[0]?.startDate ?? new Date(0), MARTINIQUE)).toBe('2027-03-01')
    expect(dayOf(events[0]?.endDate ?? new Date(0), MARTINIQUE)).toBe('2027-03-10')
  })

  it('runs a whole-days kind over its own length when no last day is given', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({ ...MIDWEEK, wholeDays: true, durationDays: 7 } as never),
    )
    const events = recordEvents()

    await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-01' }, CTX)

    expect(dayOf(events[0]?.endDate ?? new Date(0), MARTINIQUE)).toBe('2027-03-07')
  })

  it.each([
    ['before its first day', '2027-02-28'],
    ['more than a month on', '2027-04-15'],
  ])('refuses a last day %s, naming the field', async (_label, lastDay) => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({ ...MIDWEEK, wholeDays: true, durationDays: 7 } as never),
    )

    const refusal = await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-01', lastDay }, CTX).catch(
      error => error,
    )

    expect(refusal).toBeInstanceOf(ValidationError)
    expect(refusal.field).toBe('lastDay')
  })

  it('keeps a counted kind to one day (D23)', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({
        ...MIDWEEK,
        wholeDays: true,
        durationDays: 1,
        attendanceKind: 'midweek',
      } as never),
    )

    const refusal = await createProgrammeOnDay(
      db,
      { templateId: 270, day: '2027-03-01', lastDay: '2027-03-02' },
      CTX,
    ).catch(error => error)

    expect(refusal).toMatchObject({ field: 'lastDay' })
  })

  // Cleared fields are refused under themselves, like « Modifier la réunion »'s: never replaced by the kind's (a field
  // not sent at all, an older open page, is the kind's).
  it.each([
    ['startTime', { startTime: '', endTime: '19:30' }],
    ['endTime', { startTime: '18:00', endTime: '' }],
    ['endTime', { startTime: '18:00', endTime: '24:00' }],
    ['endTime', { startTime: '18:00', endTime: '18:00' }],
    // One side given against the kind's own other side.
    ['endTime', { startTime: '21:00' }],
  ])('refuses the hours of a timed kind under %s', async (field, hours) => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))

    const refusal = await createProgrammeOnDay(db, { templateId: 270, day: '2027-01-21', ...hours }, CTX).catch(
      error => error,
    )

    expect(refusal).toBeInstanceOf(ValidationError)
    expect(refusal.field).toBe(field)
    expect(db.event.create).not.toHaveBeenCalled()
  })

  // Both hours fall on the day itself: such an event would end before it starts. The person gives it other hours.
  it('refuses hours running past midnight, under their end', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))
    vi.mocked(db.recurrenceRule.findMany).mockResolvedValue([
      { ...THURSDAYS, startTime: '22:00', endTime: '00:30' },
    ] as never)

    const refusal = await createProgrammeOnDay(db, { templateId: 270, day: '2027-01-21' }, CTX).catch(error => error)

    expect(refusal).toMatchObject({ field: 'endTime' })
  })

  it.each([
    ['cleared', '', m.programs_edit_last_day_required()],
    ['before the first', '2027-02-28', m.programs_edit_last_day_before()],
    ['a month and a day on', '2027-04-01', m.programs_new_last_day_too_long({ max: 31 })],
  ])('refuses a last day of a whole-days kind that is %s, saying so', async (_label, lastDay, message) => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({ ...MIDWEEK, wholeDays: true, durationDays: 7 } as never),
    )

    const refusal = await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-01', lastDay }, CTX).catch(
      error => error,
    )

    expect(refusal).toMatchObject({ field: 'lastDay', message })
  })

  it('takes a last day a month on, the longest, and a counted kind’s own one day', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({ ...MIDWEEK, wholeDays: true, durationDays: 7 } as never),
    )
    const events = recordEvents()
    await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-01', lastDay: '2027-03-31' }, CTX)
    expect(dayOf(events[0]?.endDate ?? new Date(0), MARTINIQUE)).toBe('2027-03-31')

    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({
        ...MIDWEEK,
        wholeDays: true,
        durationDays: 1,
        attendanceKind: 'midweek',
      } as never),
    )
    await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-01', lastDay: '2027-03-01' }, CTX)
    expect(dayOf(events[1]?.endDate ?? new Date(0), MARTINIQUE)).toBe('2027-03-01')
  })

  it('reads only what the kind needs: a last day on a timed kind and hours on a whole-days one are ignored', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))
    const events = recordEvents()
    await createProgrammeOnDay(db, { templateId: 270, day: '2027-01-21', lastDay: '2027-01-25' }, CTX)
    // 19:00 – 20:45 in Martinique (UTC−4), that evening.
    expect(events[0]).toMatchObject({
      startDate: new Date('2027-01-21T23:00:00Z'),
      endDate: new Date('2027-01-22T00:45:00Z'),
      allDay: false,
    })

    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({ ...MIDWEEK, wholeDays: true, durationDays: 3 } as never),
    )
    await createProgrammeOnDay(db, { templateId: 270, day: '2027-03-01', startTime: '18:00', endTime: '19:00' }, CTX)
    expect(events[1]).toMatchObject({
      startDate: new Date('2027-03-01T04:00:00Z'),
      endDate: new Date('2027-03-04T03:59:00Z'),
      allDay: true,
    })
  })

  it('refuses a day the template already has a programme on, naming it', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))
    vi.mocked(db.event.findMany).mockResolvedValue([
      { id: 77, createdById: 42, attendance: null, _count: { items: 5 } },
    ] as never)

    const refusal = await createProgrammeOnDay(db, { templateId: 270, day: '2026-11-26' }, CTX).catch(error => error)

    expect(refusal).toBeInstanceOf(ProgrammeExistsError)
    expect(refusal.eventId).toBe(77)
    expect(db.event.create).not.toHaveBeenCalled()
  })

  it('refuses a template the congregation does not offer for programmes', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(null as never))

    await expect(createProgrammeOnDay(db, { templateId: 273, day: '2026-11-26' }, CTX)).rejects.toBeInstanceOf(
      NotFoundError,
    )
  })

  it('records the programme in the audit trail', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(MIDWEEK as never))
    recordEvents()

    await createProgrammeOnDay(db, { templateId: 270, day: '2026-11-26' }, CTX)

    expect(vi.mocked(auditInTransaction).mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ action: 'event.created', actorId: 42, entityType: 'Event', entityId: 100 }),
    )
  })

  // « Créer un nouvel évènement » (D74): an event of the kind already on that day is pointed to, never filled nor
  // doubled; its page offers « Créer le programme » when it waits for one.
  it('points to a bare event of the kind on that day instead of filling it', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(WITH_PART as never))
    vi.mocked(db.event.findMany).mockResolvedValue([{ id: 77, ...BARE }] as never)
    recordEvents()

    const refusal = await createProgrammeOnDay(db, { templateId: 270, day: '2026-11-26' }, CTX).catch(error => error)

    expect(refusal).toBeInstanceOf(ProgrammeExistsError)
    expect(refusal.eventId).toBe(77)
    expect(db.event.create).not.toHaveBeenCalled()
    expect(db.item.create).not.toHaveBeenCalled()
  })

  it('lets a prepared programme decide when a day also has an empty meeting', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(asKind(WITH_PART as never))
    vi.mocked(db.event.findMany).mockResolvedValue([
      { id: 55, ...BARE },
      { id: 77, createdById: 42, attendance: null, _count: { items: 5 } },
    ] as never)

    const refusal = await createProgrammeOnDay(db, { templateId: 270, day: '2026-11-26' }, CTX).catch(error => error)

    expect(refusal).toBeInstanceOf(ProgrammeExistsError)
    expect(refusal.eventId).toBe(77)
  })
})

describe('what a programme takes from its template', () => {
  // Sentinel labels: a fixture that happened to include a real word would give a false positive.
  it('copies each part in order, with its labels, preset and external speaker choice', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({
        ...WEEKEND,
        parts: [
          {
            id: 10,
            name: 'Discours public',
            section: '',
            track: 'A',
            trackOrder: null,
            order: 1,
            durationMin: 30,
            allowExternalSpeaker: true,
            speakerLabel: 'SPEAKER-SENTINEL-P1',
            readerLabel: null,
            presetId: 7201,
            allowedRoles: [],
          },
          {
            id: 11,
            name: 'Étude de La Tour de Garde',
            section: '',
            track: 'B',
            trackOrder: null,
            order: 2,
            durationMin: 60,
            allowExternalSpeaker: false,
            speakerLabel: 'SPEAKER-SENTINEL-P2',
            readerLabel: 'READER-SENTINEL-P2',
            presetId: null,
            allowedRoles: [],
          },
        ],
      } as never),
    )
    recordEvents()

    await createProgrammeOnDay(db, { templateId: 271, day: '2026-11-22' }, CTX)

    const parts = itemsCreatedIn(PROGRAMME_SCHEDULE)
    expect(parts).toEqual([
      expect.objectContaining({
        eventId: 100,
        templateItemId: 10010,
        name: 'Discours public',
        allowExternalSpeaker: true,
        speakerLabel: 'SPEAKER-SENTINEL-P1',
        readerLabel: null,
        presetId: 7201,
        congregationId: 7,
      }),
      expect.objectContaining({
        templateItemId: 10011,
        allowExternalSpeaker: false,
        speakerLabel: 'SPEAKER-SENTINEL-P2',
        readerLabel: 'READER-SENTINEL-P2',
        presetId: null,
      }),
    ])
  })

  it('copies who may take each part and each service', async () => {
    vi.mocked(db.eventTemplate.findFirst).mockResolvedValue(
      asKind({
        ...MIDWEEK,
        parts: [
          {
            id: 30,
            name: 'Discours',
            section: '',
            track: '',
            trackOrder: null,
            order: 1,
            durationMin: 10,
            allowExternalSpeaker: false,
            speakerLabel: null,
            readerLabel: null,
            presetId: null,
            allowedRoles: [
              { roleId: 7, asKind: 'speaker' },
              { roleId: 8, asKind: 'reader' },
            ],
          },
        ],
        serviceParts: [
          { id: 40, name: 'Son', allowedRoles: [{ roleId: 9 }] },
          { id: 41, name: 'Accueil', allowedRoles: [] },
        ],
      } as never),
    )
    recordEvents()

    await createProgrammeOnDay(db, { templateId: 270, day: '2026-11-26' }, CTX)

    // Each duty is the item its template service copies (asKind's ids: 20000 plus the legacy id).
    expect(itemsCreatedIn(DUTY_SCHEDULE)).toEqual([
      expect.objectContaining({
        eventId: 100,
        scheduleId: DUTY_SCHEDULE,
        templateItemId: 20040,
        name: 'Son',
        congregationId: 7,
      }),
      expect.objectContaining({
        eventId: 100,
        scheduleId: DUTY_SCHEDULE,
        templateItemId: 20041,
        name: 'Accueil',
        congregationId: 7,
      }),
    ])
    expect(vi.mocked(db.itemAllowedRole.createMany).mock.calls).toEqual([
      [
        {
          data: [
            { itemId: 700, roleId: 7, slot: 'main', congregationId: 7 },
            { itemId: 700, roleId: 8, slot: 'second', congregationId: 7 },
          ],
          skipDuplicates: true,
        },
      ],
      [{ data: [{ itemId: 800, roleId: 9, slot: 'main', congregationId: 7 }], skipDuplicates: true }],
    ])
  })
})
