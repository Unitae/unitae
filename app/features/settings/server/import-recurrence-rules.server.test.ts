import { beforeEach, describe, expect, it, vi } from 'vitest'

// A restore's repetitions (archive 2.34): each comes back under its restored kind as the archive
// has it, and each restored event keeps its occurrence, whether it was changed on its own, and when it got its kind's
// schedules. The seeded repetitions go first. A row the database would refuse, which would undo the whole restore, is
// left out and named in one log line; so is a link that cannot hold. Values and assignees come back re-pointed through
// the restored questions, duties and people (2.35). An older archive carries none: nothing is written for it, and the
// restore's last step gives each recurring kind its repetition (importMeetings).

const files = vi.hoisted(() => ({ content: {} as Record<string, unknown[]> }))
const logged = vi.hoisted(() => [] as { message: string; meta: unknown }[])
vi.mock('./ndjson-archive', () => ({ readNdjsonFile: (_zip: unknown, name: string) => files.content[name] ?? [] }))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({
    warn: (message: string, meta: unknown) => logged.push({ message, meta }),
    info: () => undefined,
  }),
}))

const { importRecurrenceRules } = await import('./import-recurrence-rules.server')
const { EntityIdMap } = await import('./data-transfer.type')

const created: Record<string, unknown>[] = []
const updated: { where: unknown; data: Record<string, unknown> }[] = []
const db = {
  recurrenceRule: {
    deleteMany: vi.fn(() => Promise.resolve({ count: 0 })),
    create: vi.fn(({ data }: { data: Record<string, unknown> }) => {
      created.push(data)
      return Promise.resolve({ id: 700 + created.length })
    }),
  },
  event: {
    update: vi.fn((args: { where: unknown; data: Record<string, unknown> }) => {
      updated.push(args)
      return Promise.resolve()
    }),
  },
  // Every duty restored here allows a group, and none a text.
  templateItem: {
    findMany: vi.fn(({ where }: { where: { id: { in: number[] } } }) =>
      Promise.resolve(where.id.in.map(id => ({ id, allowsGroup: true, allowsText: false }))),
    ),
  },
}

const rule = (overrides: Record<string, unknown>) => ({
  id: 1,
  eventKindId: 3,
  weekDay: 2,
  startTime: '19:00',
  endTime: '20:45',
  name: null,
  fieldValues: {},
  assignees: {},
  validFrom: '2026-09-01',
  validUntil: null,
  ...overrides,
})

const event = (overrides: Record<string, unknown>) => ({
  id: 10,
  recurrenceRuleId: 1,
  occurrenceDay: '2026-11-17',
  changedOnce: false,
  schedulesGivenAt: null,
  ...overrides,
})

/** The archive's kind 3 restored as 300, its events 10 to 13 as 1000 to 1003, its repetitions as they are created. */
function idMap() {
  const map = new EntityIdMap()
  map.set('programme-templates', 3, 300)
  for (const id of [10, 11, 12, 13]) map.set('events', id, 990 + id)
  return map
}

beforeEach(() => {
  created.length = 0
  updated.length = 0
  logged.length = 0
  files.content = {}
  vi.clearAllMocks()
})

describe('importRecurrenceRules', () => {
  it('clears the seeded repetitions before bringing the archive’s, even when the archive carries no event', async () => {
    files.content['recurrence-rules'] = [rule({})]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(db.recurrenceRule.deleteMany).toHaveBeenCalledWith({ where: { congregationId: 7 } })
    expect(db.recurrenceRule.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      db.recurrenceRule.create.mock.invocationCallOrder[0]!,
    )
  })

  // A repetition's format is the archive's own value, read as a format this version knows; anything else is not set.
  it('restores each repetition’s format as the archive names it, and not set when it names none it knows', async () => {
    files.content['recurrence-rules'] = [
      rule({ id: 1, format: 'Remote' }),
      rule({ id: 2, format: 'on-site' }),
      rule({ id: 3 }),
    ]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(created.map(data => data.format)).toEqual(['Remote', null, null])
  })

  it('leaves the congregation’s repetitions alone when the archive brings none', async () => {
    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(db.recurrenceRule.deleteMany).not.toHaveBeenCalled()
    expect(created).toEqual([])
    expect(updated).toEqual([])
  })

  it('brings each repetition back under its restored kind as the archive has it, ended ones included, without a mark', async () => {
    const map = idMap()
    files.content['recurrence-rules'] = [
      rule({ id: 1, validUntil: '2026-10-31' }),
      rule({ id: 2, weekDay: 3, name: '  Réunion du mercredi ', validFrom: '2026-11-01' }),
    ]

    await importRecurrenceRules({} as never, db as never, map, 7)

    expect(created).toEqual([
      {
        eventKindId: 300,
        weekDay: 2,
        startTime: '19:00',
        endTime: '20:45',
        name: null,
        format: null,
        validFrom: '2026-09-01',
        validUntil: '2026-10-31',
        fieldValues: {},
        assignees: {},
        congregationId: 7,
      },
      {
        eventKindId: 300,
        weekDay: 3,
        startTime: '19:00',
        endTime: '20:45',
        name: 'Réunion du mercredi',
        format: null,
        validFrom: '2026-11-01',
        validUntil: null,
        fieldValues: {},
        assignees: {},
        congregationId: 7,
      },
    ])
    expect(map.getOptional('recurrence-rules', 1)).toBe(701)
    expect(map.getOptional('recurrence-rules', 2)).toBe(702)
    expect(logged).toEqual([])
  })

  it('brings a blank name back as none', async () => {
    files.content['recurrence-rules'] = [rule({ name: '   ' })]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(created.map(data => data.name)).toEqual([null])
  })

  it('leaves out a repetition the database would refuse or whose kind did not come back, naming each in one line', async () => {
    files.content['recurrence-rules'] = [
      rule({ id: 1, eventKindId: 9 }),
      rule({ id: 2, weekDay: 7 }),
      rule({ id: 3, weekDay: 1.5 }),
      rule({ id: 4, startTime: null }),
      rule({ id: 5, validFrom: '2026-02-30' }),
      rule({ id: 6, validUntil: '2026-08-31' }),
      rule({ id: 7, validUntil: 'soon' }),
      rule({ id: 8 }),
    ]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(created).toHaveLength(1)
    expect(logged).toEqual([
      {
        message: 'Left out 7 repetition(s) the restore could not keep',
        meta: {
          congregationId: 7,
          ruleIds: { kind: [1], weekday: [2, 3], hours: [4], validity: [5, 6, 7] },
        },
      },
    ])
  })

  // A repetition's answers name its kind's questions and people, its assignees its in-form duties (by their template
  // service, as the archive names template duties) and people: each re-pointed through what came back (2.35).
  it('brings a duty’s group back where the duty allows one, and leaves out a text the duty does not allow and a group that did not come back', async () => {
    files.content['recurrence-rules'] = [
      rule({ id: 1, assignees: { 20: { group: 9 }, 21: { text: 'Autre congrégation' }, 22: { group: 99 } } }),
    ]
    const map = idMap()
    map.set('programme-template-service-roles', 20, 2000)
    map.set('programme-template-service-roles', 21, 2100)
    map.set('programme-template-service-roles', 22, 2200)
    map.set('publisher-groups', 9, 90)

    await importRecurrenceRules({} as never, db as never, map, 7)

    expect(created[0]).toMatchObject({ assignees: { 2000: { group: 90 } } })
  })

  it('brings values and assignees back re-pointed, leaving out and naming those whose question, duty or person did not', async () => {
    files.content['recurrence-rules'] = [
      rule({
        id: 1,
        fieldValues: {
          4: { value: 'Salle B', memberId: null },
          5: { value: '', memberId: 50 },
          6: { value: 'question gone', memberId: null },
        },
        assignees: { 20: 50, 21: 51, 22: 50 },
      }),
    ]
    const map = idMap()
    map.set('event-kind-fields', 4, 40)
    map.set('event-kind-fields', 5, 41)
    map.set('members', 50, 500)
    map.set('programme-template-service-roles', 20, 2000)
    map.set('programme-template-service-roles', 21, 2100)

    await importRecurrenceRules({} as never, db as never, map, 7)

    expect(created[0]).toMatchObject({
      fieldValues: { 40: { value: 'Salle B', memberId: null }, 41: { value: '', memberId: 500 } },
      assignees: { 2000: 500 },
    })
    expect(logged).toEqual([
      {
        message:
          'Restored 1 repetition(s) without some of their values or assignees, whose question, duty or person did not come back',
        meta: { congregationId: 7, ruleIds: [1] },
      },
    ])
  })

  it('links each restored event to its occurrence, keeping whether it was changed on its own', async () => {
    files.content['recurrence-rules'] = [rule({ id: 1 })]
    files.content.events = [
      event({ id: 10 }),
      // Moved to the Monday before: it still stands for its Tuesday.
      event({ id: 11, occurrenceDay: '2026-11-24', changedOnce: true }),
    ]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(updated).toEqual([
      {
        where: { id_congregationId: { id: 1000, congregationId: 7 } },
        data: { recurrenceRuleId: 701, occurrenceDay: '2026-11-17', changedOnce: false, schedulesGivenAt: null },
      },
      {
        where: { id_congregationId: { id: 1001, congregationId: 7 } },
        data: { recurrenceRuleId: 701, occurrenceDay: '2026-11-24', changedOnce: true, schedulesGivenAt: null },
      },
    ])
  })

  it('keeps when an event got its kind’s schedules, linked or not', async () => {
    files.content.events = [
      event({ id: 10, recurrenceRuleId: null, occurrenceDay: null, schedulesGivenAt: '2026-11-02T03:00:00.000Z' }),
    ]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(updated).toEqual([
      {
        where: { id_congregationId: { id: 1000, congregationId: 7 } },
        data: {
          recurrenceRuleId: null,
          occurrenceDay: null,
          changedOnce: false,
          schedulesGivenAt: new Date('2026-11-02T03:00:00.000Z'),
        },
      },
    ])
  })

  it('brings back unlinked an event whose link cannot hold, naming them in one line', async () => {
    files.content['recurrence-rules'] = [rule({ id: 1 }), rule({ id: 2, eventKindId: 9 })]
    files.content.events = [
      // Its repetition did not come back.
      event({ id: 10, recurrenceRuleId: 2, changedOnce: true }),
      event({ id: 11, occurrenceDay: 'mardi' }),
      event({ id: 12, occurrenceDay: '2026-11-17' }),
      // A second event for the occurrence event 12 stands for.
      event({ id: 13, occurrenceDay: '2026-11-17' }),
    ]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(updated.map(({ where, data }) => [where, data.recurrenceRuleId, data.changedOnce])).toEqual([
      [{ id_congregationId: { id: 1002, congregationId: 7 } }, 701, false],
    ])
    expect(logged.at(-1)).toEqual({
      message: 'Restored 3 event(s) unlinked from their repetition',
      meta: { congregationId: 7, eventIds: [10, 11, 13] },
    })
  })

  it('drops a time it cannot read for when an event got its schedules, never a link', async () => {
    files.content['recurrence-rules'] = [rule({ id: 1 })]
    files.content.events = [event({ id: 10, schedulesGivenAt: 'yesterday', changedOnce: 'yes' })]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(updated.map(({ data }) => data)).toEqual([
      { recurrenceRuleId: 701, occurrenceDay: '2026-11-17', changedOnce: false, schedulesGivenAt: null },
    ])
  })

  it('writes nothing for an older archive’s events, which carry none of it, nor for one that did not come back', async () => {
    files.content.events = [
      { id: 10, name: 'Réunion de semaine' },
      event({ id: 99, recurrenceRuleId: null, occurrenceDay: null, schedulesGivenAt: '2026-11-02T03:00:00.000Z' }),
    ]

    await importRecurrenceRules({} as never, db as never, idMap(), 7)

    expect(updated).toEqual([])
    expect(logged).toEqual([])
  })
})
