import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    eventTemplate: { findMany: vi.fn() },
    event: { findMany: vi.fn(), groupBy: vi.fn() },
  },
}))

const { getProgrammeCreationData } = await import('./programme-creation.queries')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

const MARTINIQUE = 'America/Martinique'

function template(id: number, name: string, weekDay: number | null) {
  return {
    id,
    name,
    color: '#3b82f6',
    weekDay,
    startTime: '19:00',
    endTime: '20:45',
    // None of its rows left outside a schedule template.
    _count: { parts: 0, serviceParts: 0 },
    fields: [],
    scheduleTemplates: [
      { scheduleTemplate: { name: null, kind: 'programme', _count: { parts: 15, serviceParts: 0 } } },
      { scheduleTemplate: { name: 'Services', kind: 'duty', _count: { parts: 0, serviceParts: 4 } } },
    ],
  }
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('getProgrammeCreationData', () => {
  it('lists regular meetings Monday first, then the templates without a day, by name', async () => {
    vi.mocked(db.eventTemplate.findMany).mockResolvedValue([
      template(271, 'Réunion du week-end', 0),
      template(272, 'Mémorial', null),
      template(270, 'Réunion de semaine', 4),
      template(274, 'Assemblée', null),
    ] as never)

    const { templates } = await getProgrammeCreationData(db, {
      congregationId: 7,
      templateIds: null,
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
      weekDay: 4,
      startTime: '19:00',
      endTime: '20:45',
      parts: 15,
      services: 4,
      schedules: [
        { name: null, kind: 'programme', items: 15 },
        { name: 'Services', kind: 'duty', items: 4 },
      ],
      // Its questions (D15), asked of a meeting created on its own.
      fields: [],
    })
  })

  it('gives each template the schedules its meetings arrive with, in its order, none that brings nothing', async () => {
    const midweek = template(270, 'Réunion de semaine', 4)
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
    })

    expect(result).toEqual({ templates: [], people: [] })
    expect(db.event.findMany).not.toHaveBeenCalled()
  })
})
