import { beforeEach, describe, expect, it, vi } from 'vitest'

const readNdjsonFile = vi.fn()
vi.mock('./ndjson-archive', () => ({ readNdjsonFile: (...args: unknown[]) => readNdjsonFile(...args) }))
const warn = vi.fn()
vi.mock('~/shared/infra/logger.server', () => ({ createLogger: () => ({ warn, info: vi.fn() }) }))

// The roles a kind's responsible may be: those the congregation may delegate (the setter's rule).
const delegatable = vi.hoisted(() => ({ ids: [70] as number[] }))
vi.mock('~/shared/domain/roles.server', () => ({
  listDelegatableRoles: () => Promise.resolve(delegatable.ids.map(id => ({ id }))),
}))

const { importEventTemplates } = await import('./import-event-templates.server')
const { EntityIdMap } = await import('./data-transfer.type')

// The kind as written, with its own hours: what the archive said of its recurrence is read from the archive alone (8a-3b).
const WRITTEN = { startTime: '19:00', endTime: '20:45' }

const db = {
  eventTemplate: {
    findFirst: vi.fn(),
    update: vi.fn().mockResolvedValue(WRITTEN),
    create: vi.fn().mockResolvedValue({ id: 900, ...WRITTEN }),
  },
}

const template = (overrides: Record<string, unknown> = {}) => ({
  id: 3,
  name: 'Réunion de semaine',
  key: 'midweek-meeting',
  description: '',
  weekDay: 4,
  isRecurring: true,
  color: '#3b82f6',
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.eventTemplate.update.mockResolvedValue(WRITTEN)
  db.eventTemplate.create.mockResolvedValue({ id: 900, ...WRITTEN })
})

describe('importEventTemplates — day-off', () => {
  // An archive from before the day-off events were dropped has their template: it is not restored, nor mapped, so
  // nothing can attach to it.
  it('does not restore an archive’s day-off template', async () => {
    const idMap = new EntityIdMap()
    readNdjsonFile.mockResolvedValue([template({ id: 9, key: 'day-off', name: 'Absence' }), template()])
    db.eventTemplate.findFirst.mockResolvedValue(null)

    await importEventTemplates({} as never, db as never, idMap, 1)

    expect(db.eventTemplate.create).toHaveBeenCalledTimes(1)
    expect(db.eventTemplate.create.mock.calls[0][0].data.key).toBe('midweek-meeting')
    expect(idMap.getOptional('programme-templates', 9)).toBeNull()
  })
})

describe('importEventTemplates — attendance', () => {
  it('keeps an existing template’s kind when the archive predates attendance (before 2.15)', async () => {
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template()])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    const [[{ data }]] = db.eventTemplate.update.mock.calls
    expect(data).not.toHaveProperty('attendanceKind')
  })

  it('restores the kind an archive carries', async () => {
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template({ attendanceKind: 'none' })])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data.attendanceKind).toBe('none')
  })

  it('gives a new template from an older archive the default of its key, as the migration did', async () => {
    db.eventTemplate.findFirst.mockResolvedValue(null)
    readNdjsonFile.mockResolvedValue([
      template(),
      template({ id: 4, key: 'memorial' }),
      template({ id: 5, key: 'field-service' }),
    ])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.create.mock.calls.map(([{ data }]) => data.attendanceKind)).toEqual([
      'midweek',
      'separate',
      'none',
    ])
  })

  // A kind this version does not know (a newer archive, a hand edit) must not silently stop a meeting from counting.
  it('keeps an existing template’s kind when the archive’s is unknown, and says so', async () => {
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template({ attendanceKind: 'circuit' })])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data).not.toHaveProperty('attendanceKind')
    expect(warn).toHaveBeenCalled()
  })

  it('gives a new template with an unknown kind the default of its key, and says so', async () => {
    db.eventTemplate.findFirst.mockResolvedValue(null)
    readNdjsonFile.mockResolvedValue([template({ attendanceKind: 'circuit' })])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.create.mock.calls[0][0].data.attendanceKind).toBe('midweek')
    expect(warn).toHaveBeenCalled()
  })
})

describe('importEventTemplates — hours', () => {
  // Before v2.16 the archive had no hours: a restored template kept the hours the congregation it landed in already
  // had (the seeded ones) or got the default 19:00 – 21:00, and the meetings created ahead took those hours.
  // The kind's own weekday, hours and flag are written by nothing (8a-3b); its recurrence takes them from the archive.
  it('answers the weekday and hours an archive carries for each kind, and writes none of them on it', async () => {
    db.eventTemplate.findFirst.mockResolvedValueOnce({ id: 30 }).mockResolvedValueOnce(null)
    readNdjsonFile.mockResolvedValue([
      template({ startTime: '19:30', endTime: '21:15' }),
      template({ id: 4, key: 'weekend-meeting', weekDay: 6, startTime: '10:00', endTime: '11:45' }),
    ])

    const archived = await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    for (const { data } of [db.eventTemplate.update.mock.calls[0][0], db.eventTemplate.create.mock.calls[0][0]]) {
      for (const column of ['weekDay', 'isRecurring', 'startTime', 'endTime', 'generatedUntil']) {
        expect(data).not.toHaveProperty(column)
      }
    }
    expect([archived.get(30), archived.get(900)]).toEqual([
      { weekDay: 4, startTime: '19:30', endTime: '21:15', generatedUntil: null },
      { weekDay: 6, startTime: '10:00', endTime: '11:45', generatedUntil: null },
    ])
  })

  // An archive older than 2.16 carries no hours: a seeded meeting takes the seed's, as the kind it lands on held them;
  // any other type the hours a new type always had.
  it('gives an archive without hours (before v2.16) a seeded meeting’s seeded hours, another type 19:00–21:00', async () => {
    db.eventTemplate.findFirst.mockResolvedValueOnce({ id: 30 }).mockResolvedValueOnce(null)
    readNdjsonFile.mockResolvedValue([template(), template({ id: 4, key: 'field-service' })])

    const archived = await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect([archived.get(30), archived.get(900)]).toEqual([
      { weekDay: 4, startTime: '19:00', endTime: '20:45', generatedUntil: null },
      { weekDay: 4, startTime: '19:00', endTime: '21:00', generatedUntil: null },
    ])
  })
})

// An archive made before 20261203090000_freeform_kind_spelling carries the built-in type's old seeded name: restoring it
// gives what the migration gave live data, and leaves any other name as the archive has it.
describe('importEventTemplates — the built-in type’s spelling', () => {
  it('restores the old seeded name as « Autre évènement », on an existing type and a new one', async () => {
    db.eventTemplate.findFirst.mockResolvedValueOnce({ id: 30 }).mockResolvedValueOnce(null)
    readNdjsonFile.mockResolvedValue([
      template({ key: 'freeform', name: 'Autre événement', isRecurring: false }),
      template({ id: 4, key: 'freeform', name: 'Autre événement', isRecurring: false }),
    ])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect([
      db.eventTemplate.update.mock.calls[0][0].data.name,
      db.eventTemplate.create.mock.calls[0][0].data.name,
    ]).toEqual(['Autre évènement', 'Autre évènement'])
  })

  it('keeps a name the congregation chose, and the same words on a type of another key', async () => {
    db.eventTemplate.findFirst.mockResolvedValue(null)
    readNdjsonFile.mockResolvedValue([
      template({ key: 'freeform', name: 'Divers', isRecurring: false }),
      template({ id: 4, key: 'own', name: 'Autre événement' }),
    ])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.create.mock.calls.map(call => call[0].data.name)).toEqual(['Divers', 'Autre événement'])
  })
})

describe('importEventTemplates — the type’s own responsible (2.26)', () => {
  it('restores the role an archive names, through the restored roles, on an existing type and a new one', async () => {
    const idMap = new EntityIdMap()
    idMap.set('roles', 7, 70)
    db.eventTemplate.findFirst.mockResolvedValueOnce({ id: 30 }).mockResolvedValueOnce(null)
    readNdjsonFile.mockResolvedValue([
      template({ responsibleRoleId: 7 }),
      template({ id: 4, key: 'field-service', responsibleRoleId: 7 }),
    ])

    await importEventTemplates({} as never, db as never, idMap, 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data.responsibleRoleId).toBe(70)
    expect(db.eventTemplate.create.mock.calls[0][0].data.responsibleRoleId).toBe(70)
  })

  it('names no one when the archive names no one', async () => {
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template({ responsibleRoleId: null })])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data.responsibleRoleId).toBeNull()
  })

  // The setter's rules (setEventKindResponsible): an archive edited by hand never grants what Réglages would refuse.
  it('leaves an existing type’s responsible alone for a role that did not come back, and says so', async () => {
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template({ responsibleRoleId: 8 })])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data).not.toHaveProperty('responsibleRoleId')
    expect(warn).toHaveBeenCalled()
  })

  it('gives a new type no responsible for a role that did not come back, and says so', async () => {
    db.eventTemplate.findFirst.mockResolvedValue(null)
    readNdjsonFile.mockResolvedValue([template({ responsibleRoleId: 8 })])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.create.mock.calls[0][0].data).not.toHaveProperty('responsibleRoleId')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('named no one'), expect.anything())
  })

  it('names no one for a role the congregation may not delegate, and says so', async () => {
    const idMap = new EntityIdMap()
    idMap.set('roles', 9, 90)
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template({ responsibleRoleId: 9 })])

    await importEventTemplates({} as never, db as never, idMap, 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data.responsibleRoleId).toBeNull()
    expect(warn).toHaveBeenCalled()
  })

  it('never names one on the built-in type', async () => {
    const idMap = new EntityIdMap()
    idMap.set('roles', 7, 70)
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template({ key: 'freeform', name: 'Autre évènement', responsibleRoleId: 7 })])

    await importEventTemplates({} as never, db as never, idMap, 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data.responsibleRoleId).toBeNull()
  })

  it('leaves an existing type’s responsible alone when the archive predates it', async () => {
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template()])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data).not.toHaveProperty('responsibleRoleId')
  })
})

describe('importEventTemplates — its length (2.32)', () => {
  it('restores whole days and their number, on an existing type and a new one', async () => {
    db.eventTemplate.findFirst.mockResolvedValueOnce({ id: 30 }).mockResolvedValueOnce(null)
    readNdjsonFile.mockResolvedValue([
      template({ wholeDays: true, durationDays: 7, attendanceKind: 'none' }),
      template({ id: 4, key: 'cleaning', wholeDays: true, durationDays: 7, attendanceKind: 'none' }),
    ])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data).toMatchObject({ wholeDays: true, durationDays: 7 })
    expect(db.eventTemplate.create.mock.calls[0][0].data).toMatchObject({ wholeDays: true, durationDays: 7 })
  })

  it('leaves an existing type’s length alone when the archive predates it', async () => {
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template()])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data).not.toHaveProperty('wholeDays')
    expect(db.eventTemplate.update.mock.calls[0][0].data).not.toHaveProperty('durationDays')
  })

  // A counted type lasting several days would break the database's rule (D23): it comes back as one day.
  it('brings a counted type back as one day, whatever the archive says', async () => {
    db.eventTemplate.findFirst.mockResolvedValue({ id: 30 })
    readNdjsonFile.mockResolvedValue([template({ wholeDays: true, durationDays: 3, attendanceKind: 'midweek' })])

    await importEventTemplates({} as never, db as never, new EntityIdMap(), 1)

    expect(db.eventTemplate.update.mock.calls[0][0].data).toMatchObject({ wholeDays: true, durationDays: 1 })
  })
})
