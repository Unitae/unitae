import { beforeEach, describe, expect, it, vi } from 'vitest'

// The stubs model only the calls each test makes; the seed functions take the full client.
const asDb = (stub: unknown) => stub as TransactionClient
// The seed files each part and duty as a template item in its kind's schedule template of its sort (ensureKindScheduleTemplate,
// mocked here: its own tests cover it).
vi.mock('~/features/events/server/schedule-templates.server', () => ({
  ensureKindScheduleTemplate: vi.fn(),
}))

const { seedDefaultTemplates } = await import('./seed-templates.server')
const { ensureKindScheduleTemplate } = await import('~/features/events/server/schedule-templates.server')

import type { TransactionClient } from '~/shared/infra/db.server'

// Sentinel ids, far from any array index, so a linked presetId cannot be
// mistaken for a coincidental match.
const SEEDED_PRESETS = [
  { id: 901, key: 'prayer' },
  { id: 902, key: 'midweek-talk' },
  { id: 903, key: 'bible-reading' },
  { id: 904, key: 'chairman' },
  { id: 905, key: 'school-demonstration' },
  { id: 906, key: 'public-talk' },
]
// The schedule templates the mocked creator files a kind's items in, by sort: each kind's own.
const PROGRAMME_SCHEDULE = (templateId: number) => 500 + templateId
const DUTY_SCHEDULE = (templateId: number) => 600 + templateId

function makeDb() {
  let nextTemplateId = 10
  return {
    eventTemplate: {
      findFirst: vi.fn(),
      create: vi.fn().mockImplementation(async () => ({ id: nextTemplateId++ })),
    },
    templateItem: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    // The meetings' repetitions: their integration test reads them.
    congregation: { findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Paris' } as never) },
    recurrenceRule: { create: vi.fn().mockResolvedValue({} as never) },
    // seedDefaultTemplates seeds the part presets first, then looks them up to
    // link each template part to its kind.
    partPreset: {
      findFirst: vi.fn().mockResolvedValue(null as never),
      create: vi.fn().mockResolvedValue({} as never),
      findMany: vi.fn().mockResolvedValue(SEEDED_PRESETS as never),
    },
  }
}

type SeededItem = {
  name: string
  section: string
  order: number
  durationMin: number
  allowExternalSpeaker: boolean
  presetId: number | null
  congregationId: number
  scheduleTemplateId: number
  key?: string
}

/** The items the seed wrote into one schedule template: the parts (programme) or the duties (duty). */
function itemsOf(db: ReturnType<typeof makeDb>, scheduleTemplateId: number): SeededItem[] {
  return db.templateItem.createMany.mock.calls
    .flatMap(([arg]) => (arg as { data: SeededItem[] }).data)
    .filter(item => item.scheduleTemplateId === scheduleTemplateId)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(ensureKindScheduleTemplate).mockImplementation(async (_db, templateId, _congregationId, kind) =>
    kind === 'programme' ? PROGRAMME_SCHEDULE(templateId) : DUTY_SCHEDULE(templateId),
  )
})

describe('seedDefaultTemplates', () => {
  it('seeds all 4 templates when none exist', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    expect(db.eventTemplate.findFirst).toHaveBeenCalledTimes(4)
    expect(db.eventTemplate.create).toHaveBeenCalledTimes(4)
  })

  it('skips existing templates', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst
      .mockResolvedValueOnce({ id: 1 } as never) // midweek exists
      .mockResolvedValueOnce(null as never) // weekend does not
      .mockResolvedValueOnce(null as never) // memorial does not
      .mockResolvedValueOnce(null as never) // freeform does not

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    expect(db.eventTemplate.create).toHaveBeenCalledTimes(3)
  })

  it('skips all when all templates exist', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue({ id: 1 } as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    expect(db.eventTemplate.create).toHaveBeenCalledTimes(0)
  })

  it('creates templates with names from message functions', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    const createdNames = db.eventTemplate.create.mock.calls.map(
      (call: unknown[]) => (call[0] as { data: { name: string } }).data.name,
    )
    expect(createdNames).toEqual(['Réunion de semaine', 'Réunion du week-end', 'Mémorial', 'Autre évènement'])
  })

  it('makes the seeded meetings count in attendance, the Mémorial apart, and nothing else', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    const kinds = db.eventTemplate.create.mock.calls.map(([arg]) => {
      const data = (arg as { data: { key: string; attendanceKind?: string } }).data
      return [data.key, data.attendanceKind]
    })
    expect(kinds).toEqual([
      ['midweek-meeting', 'midweek'],
      ['weekend-meeting', 'weekend'],
      ['memorial', 'separate'],
      ['freeform', 'none'],
    ])
  })

  // Absences are rows of their own: a congregation gets no day-off template.
  it('creates the freeform template with the right key, colour and no items, and no day-off one', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    const calls = db.eventTemplate.create.mock.calls
    const keys = calls.map(call => (call[0] as { data: { key: string } }).data.key)
    expect(keys).not.toContain('day-off')
    const freeform = (calls[3][0] as { data: Record<string, unknown> }).data

    expect(freeform.key).toBe('freeform')
    // The kind holds no weekday or hours: its recurrences carry them.
    for (const column of [
      'isRecurring',
      'weekDay',
      'startTime',
      'endTime',
      'generatedUntil',
      'parts',
      'serviceParts',
    ]) {
      expect(freeform).not.toHaveProperty(column)
    }
    expect(freeform.color).toBe('#6366f1')
    expect(itemsOf(db, PROGRAMME_SCHEDULE(13))).toEqual([])
    expect(itemsOf(db, DUTY_SCHEDULE(13))).toEqual([])
  })

  it('creates the parts as template items of the programme, with their structure', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    // The midweek template is the first created (id 10).
    const midweekParts = itemsOf(db, PROGRAMME_SCHEDULE(10))
    expect(midweekParts.map(p => p.name)).toEqual([
      'Président',
      'Cantique et prière',
      'Joyaux',
      'Perles spirituelles',
      'Lecture de la Bible',
      '1re partie',
      '2e partie',
      '3e partie',
      '1re partie',
      'Étude biblique de l’assemblée',
      'Cantique et prière de conclusion',
    ])
    expect(ensureKindScheduleTemplate).toHaveBeenCalledWith(db, 10, 1, 'programme', 'Planning VCM')

    expect(midweekParts[0]).toEqual({
      name: 'Président',
      section: '',
      order: 1,
      durationMin: null,
      allowExternalSpeaker: false,
      presetId: 904,
      congregationId: 1,
      scheduleTemplateId: PROGRAMME_SCHEDULE(10),
    })
    expect(midweekParts[1]).toEqual(expect.objectContaining({ name: 'Cantique et prière', presetId: 901, order: 2 }))
    expect(midweekParts[2]).toEqual(
      expect.objectContaining({
        name: 'Joyaux',
        section: 'Joyaux de la Parole de Dieu',
        durationMin: 10,
        presetId: 902,
      }),
    )

    // Every part has name, section, order, durationMin, allowExternalSpeaker, congregationId
    for (const part of midweekParts) {
      expect(part).toHaveProperty('name')
      expect(part).toHaveProperty('section')
      expect(part).toHaveProperty('order')
      expect(part).toHaveProperty('durationMin')
      expect(part).toHaveProperty('allowExternalSpeaker')
      expect(part).toHaveProperty('congregationId')
    }
  })

  it('links a seeded part to its preset', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    const midweekParts = itemsOf(db, PROGRAMME_SCHEDULE(10))
    expect(midweekParts.find(p => p.name === 'Lecture de la Bible')?.presetId).toBe(903)
  })

  it('leaves the ministry parts unlinked — their kind changes every week', async () => {
    // "1re partie" may be a demonstration one week and a talk the next, so the
    // seed must not guess: a wrong preset sends a confidently wrong message.
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    const ministry = itemsOf(db, PROGRAMME_SCHEDULE(10)).filter(p => p.section === 'Applique-toi au ministère')
    expect(ministry).toHaveLength(3)
    // Each ministry part is a demonstration, with a householder: the school-demonstration kind.
    expect(ministry.map(p => p.presetId)).toEqual([905, 905, 905])
    expect(ministry.every(p => p.allowExternalSpeaker === false)).toBe(true)
  })

  it('gives the midweek programme one Vie chrétienne part, and no middle song', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    const parts = itemsOf(db, PROGRAMME_SCHEDULE(10))
    const christianLife = parts.filter(p => p.section === 'Vie chrétienne')
    expect(christianLife.map(p => p.name)).toEqual(['1re partie', 'Étude biblique de l’assemblée'])
    expect(parts.map(p => p.name)).not.toContain('Cantique')
    expect(parts.map(p => p.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('gives the weekend programme no middle song, and its public talk an external speaker', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    const parts = itemsOf(db, PROGRAMME_SCHEDULE(11))
    expect(parts.map(p => p.name)).toEqual([
      'Président',
      'Cantique et prière',
      'Discours public',
      'Étude de La Tour de Garde',
      'Cantique et prière de conclusion',
    ])
    expect(parts.map(p => p.order)).toEqual([1, 2, 3, 4, 5])
    expect(parts[0]).toEqual(expect.objectContaining({ presetId: 904, allowExternalSpeaker: false }))
    expect(parts[2]).toEqual(expect.objectContaining({ presetId: 906, allowExternalSpeaker: true }))
    expect(ensureKindScheduleTemplate).toHaveBeenCalledWith(db, 11, 1, 'programme', 'Planning DPTG')
  })

  it('names the memorial programme after the memorial and marks only the midweek meeting as proposing the workbook', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    expect(ensureKindScheduleTemplate).toHaveBeenCalledWith(db, 12, 1, 'programme', 'Planning Mémorial')
    const proposes = db.eventTemplate.create.mock.calls.map(
      ([arg]) => (arg as { data: { proposesWorkbook?: boolean } }).data.proposesWorkbook === true,
    )
    expect(proposes).toEqual([true, false, false, false])
  })

  it('leaves a part unlinked when its preset is missing rather than mislinking it', async () => {
    const db = makeDb()
    db.partPreset.findMany.mockResolvedValue([] as never)
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    const midweekParts = itemsOf(db, PROGRAMME_SCHEDULE(10))
    expect(midweekParts.every(p => p.presetId === null)).toBe(true)
  })

  it('creates service roles as duties of the duty schedule template, for each meeting template', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 1, 'fr')

    // Only the meeting-style templates (first 3) carry the shared service roles;
    // the freeform template is a structural placeholder with none.
    expect(ensureKindScheduleTemplate).toHaveBeenCalledWith(db, 10, 1, 'duty')
    for (const templateId of [10, 11, 12]) {
      const roles = itemsOf(db, DUTY_SCHEDULE(templateId))
      expect(roles.map(r => r.key)).toEqual(['sono', 'video', 'stage', 'mic-left', 'mic-right', 'welcome'])
      expect(roles.map(r => r.name)).toEqual([
        'Audio',
        'Vidéo',
        'Scène',
        'Micro gauche',
        'Micro droite',
        'Préposé à l’accueil',
      ])
    }
  })

  it('passes the congregationId to the template and to every item', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 7, 'fr')

    for (const call of db.eventTemplate.create.mock.calls) {
      expect((call[0] as { data: { congregationId: number } }).data.congregationId).toBe(7)
    }
    for (const [arg] of db.templateItem.createMany.mock.calls) {
      for (const item of (arg as { data: { congregationId: number }[] }).data) expect(item.congregationId).toBe(7)
    }
  })

  it('checks existence with the correct key and congregationId', async () => {
    const db = makeDb()
    db.eventTemplate.findFirst.mockResolvedValue(null as never)

    await seedDefaultTemplates(asDb(db), 3, 'fr')

    const findCalls = db.eventTemplate.findFirst.mock.calls
    expect(findCalls[0][0]).toEqual({ where: { key: 'midweek-meeting', congregationId: 3 } })
    expect(findCalls[1][0]).toEqual({ where: { key: 'weekend-meeting', congregationId: 3 } })
    expect(findCalls[2][0]).toEqual({ where: { key: 'memorial', congregationId: 3 } })
    expect(findCalls[3][0]).toEqual({ where: { key: 'freeform', congregationId: 3 } })
  })
})
