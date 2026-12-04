import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    eventTemplate: { findMany: vi.fn() },
    event: { findMany: vi.fn(), groupBy: vi.fn() },
    recurrenceRule: { findMany: vi.fn() },
  },
}))

const CHOICES = { groups: [{ id: 2, name: 'Nord' }], roles: [], people: [] }
// The people offered are those still with the congregation, and whoever an audience names: here, those named.
vi.mock('./audience-choices.queries', () => ({ audienceChoices: vi.fn() }))
const choicesFor = async (_db: unknown, _congregationId: number, current?: { members: readonly number[] }) => ({
  ...CHOICES,
  people: (current?.members ?? []).map(id => ({ id, firstname: null, lastname: null })),
})

const { getProgrammeCreationData } = await import('./programme-creation.queries')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

const MARTINIQUE = 'America/Martinique'

const TODAY = '2026-12-02'

/** A repetition of a kind, in force. */
const rule = (eventKindId: number, weekDay: number) => ({
  id: eventKindId,
  eventKindId,
  weekDay,
  startTime: '19:00',
  endTime: '20:45',
  validFrom: '2026-09-01',
  validUntil: null,
})

function template(id: number, name: string) {
  return {
    id,
    name,
    color: '#3b82f6',
    wholeDays: false,
    durationDays: 1,
    attendanceKind: 'none',
    restricted: false,
    audience: [],
    // None of its rows left outside a schedule template.
    _count: { parts: 0, serviceParts: 0 },
    fields: [],
    scheduleTemplates: [
      { scheduleTemplate: { name: null, kind: 'programme', _count: { parts: 15, serviceParts: 0 } } },
      { scheduleTemplate: { name: 'Services', kind: 'duty', _count: { parts: 0, serviceParts: 4 } } },
    ],
  }
}

const { audienceChoices } = await import('./audience-choices.queries')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.recurrenceRule.findMany).mockResolvedValue([])
  vi.mocked(audienceChoices).mockImplementation(choicesFor)
})

describe('getProgrammeCreationData', () => {
  it('lists regular meetings Monday first, then the templates without a day, by name', async () => {
    vi.mocked(db.eventTemplate.findMany).mockResolvedValue([
      template(271, 'Réunion du week-end'),
      template(272, 'Mémorial'),
      template(270, 'Réunion de semaine'),
      template(274, 'Assemblée'),
    ] as never)
    vi.mocked(db.recurrenceRule.findMany).mockResolvedValue([rule(271, 0), rule(270, 4)] as never)

    const { templates } = await getProgrammeCreationData(db, {
      congregationId: 7,
      templateIds: null,
      today: TODAY,
    })

    expect(templates.map(row => row.name)).toEqual([
      'Réunion de semaine',
      'Réunion du week-end',
      'Assemblée',
      'Mémorial',
    ])
    expect(templates[0]).toEqual({
      id: 270,
      name: 'Réunion de semaine',
      color: '#3b82f6',
      habit: { count: 1, usualDay: 4, latestDay: 4, startTime: '19:00', endTime: '20:45' },
      wholeDays: false,
      durationDays: 1,
      schedules: [
        { name: null, kind: 'programme', items: 15 },
        { name: 'Services', kind: 'duty', items: 4 },
      ],
      // Its questions (D15), asked of a meeting created on its own.
      fields: [],
      // A kind counted for the averages asks nothing of who it is for (D80); this one counts nowhere.
      audience: { restricted: false, groups: [], roles: [], members: [] },
    })
  })

  it('gives each template the schedules its meetings arrive with, in its order, none that brings nothing', async () => {
    const midweek = template(270, 'Réunion de semaine')
    vi.mocked(db.eventTemplate.findMany).mockResolvedValue([
      {
        ...midweek,
        scheduleTemplates: [
          ...midweek.scheduleTemplates,
          { scheduleTemplate: { name: 'Nettoyage', kind: 'duty', _count: { parts: 0, serviceParts: 0 } } },
          // Counted on its own kind: a duty template holding parts but no service brings nothing.
          { scheduleTemplate: { name: 'Croisé', kind: 'duty', _count: { parts: 3, serviceParts: 0 } } },
        ],
      },
    ] as never)

    const { templates } = await getProgrammeCreationData(db, {
      congregationId: 7,
      templateIds: null,
      today: TODAY,
    })

    expect(templates[0]?.schedules).toEqual([
      { name: null, kind: 'programme', items: 15 },
      { name: 'Services', kind: 'duty', items: 4 },
    ])
  })

  it('asks nothing more when there is no template', async () => {
    vi.mocked(db.eventTemplate.findMany).mockResolvedValue([] as never)

    const result = await getProgrammeCreationData(db, {
      congregationId: 7,
      templateIds: [],
      today: TODAY,
    })

    expect(result).toEqual({ templates: [], people: [], audienceChoices: { ...CHOICES, people: [] } })
    expect(db.event.findMany).not.toHaveBeenCalled()
  })

  // « Pour qui » (D81): each kind's default for its new events, none on a kind counted for the averages (D80), and what
  // the field offers, someone a default names who has left included.
  it('gives each kind its default audience, none to a counted one, and what « Pour qui » offers', async () => {
    vi.mocked(db.eventTemplate.findMany).mockResolvedValue([
      { ...template(280, 'Semaine'), attendanceKind: 'midweek', restricted: false, audience: [] },
      {
        ...template(281, 'Prédication'),
        attendanceKind: 'none',
        restricted: true,
        audience: [
          { groupId: 2, roleId: null, memberId: null },
          { groupId: null, roleId: null, memberId: 9 },
        ],
      },
      { ...template(282, 'Nettoyage'), attendanceKind: 'separate', restricted: false, audience: [] },
    ] as never)
    const data = await getProgrammeCreationData(db, { congregationId: 7, templateIds: null, today: TODAY })
    const audience = (id: number) => data.templates.find(row => row.id === id)?.audience
    expect(audience(280)).toBeNull()
    expect(audience(281)).toEqual({ restricted: true, groups: [2], roles: [], members: [9] })
    expect(audience(282)).toEqual({ restricted: false, groups: [], roles: [], members: [] })
    expect(data.audienceChoices.groups).toEqual(CHOICES.groups)
    expect(data.audienceChoices.people.map(person => person.id)).toEqual([9])
  })
})
