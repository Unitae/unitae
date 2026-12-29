import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    attribution: { count: vi.fn(), findMany: vi.fn() },
    territory: { findUnique: vi.fn() },
  },
}))

vi.mock('~/shared/utils/pagination.server', () => ({
  paginationFromUrl: vi.fn(() => ({ offset: 0, size: 25, page: 1, pages: 1, total: 0 })),
}))

const { findActiveAttributionsForPublisher, findTerritoryWithHistory } = await import('./attributions.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
})

describe('findActiveAttributionsForPublisher', () => {
  it('retourne les attributions actives avec le territoire inclus', async () => {
    const fakeAttributions = [
      { id: 1, publisherId: 42, endDate: null, territory: { id: 10, number: 'T-1' } },
      { id: 2, publisherId: 42, endDate: null, territory: { id: 20, number: 'T-2' } },
    ]
    vi.mocked(db.attribution.findMany).mockResolvedValue(fakeAttributions as never)

    const result = await findActiveAttributionsForPublisher(db as never, 42, 1)

    expect(result).toEqual(fakeAttributions)
    expect(db.attribution.findMany).toHaveBeenCalledWith({
      where: { publisherId: 42, endDate: null, congregationId: 1 },
      include: {
        territory: { omit: { zone: true }, include: { kind: { select: { key: true, name: true } } } },
      },
      orderBy: [{ startDate: 'asc' }],
    })
  })

  it("retourne un tableau vide quand le proclamateur n'a pas d'attribution", async () => {
    vi.mocked(db.attribution.findMany).mockResolvedValue([])

    const result = await findActiveAttributionsForPublisher(db as never, 99, 1)

    expect(result).toEqual([])
  })
})

describe('findTerritoryWithHistory', () => {
  it('retourne le territoire avec ses allées et toutes les attributions', async () => {
    const fakeTerritory = {
      id: 10,
      number: 'T-1',
      entrances: [{ id: 1, buildings: [{ id: 1, active: true }] }],
      attributions: [
        { id: 1, endDate: null, publisher: { id: 42, firstname: 'Jean' } },
        { id: 2, endDate: new Date('2025-01-15'), publisher: { id: 43, firstname: 'Paul' } },
      ],
    }
    vi.mocked(db.territory.findUnique).mockResolvedValue(fakeTerritory as never)

    const result = await findTerritoryWithHistory(db as never, 10, 1)

    expect(result).toEqual(fakeTerritory)
    expect(db.territory.findUnique).toHaveBeenCalledWith({
      where: {
        id_congregationId: { id: 10, congregationId: 1 },
      },
      include: {
        kind: { select: { key: true, name: true } },
        entrances: {
          where: { buildings: { some: { active: true } } },
          include: { buildings: { where: { active: true } } },
        },
        attributions: {
          include: { publisher: true },
          orderBy: [{ startDate: 'desc' }],
        },
      },
    })
  })

  it('exclut les allées dont toutes les adresses sont désactivées dans la prospection', async () => {
    vi.mocked(db.territory.findUnique).mockResolvedValue({ id: 10, entrances: [], attributions: [] } as never)

    await findTerritoryWithHistory(db as never, 10, 1)

    const call = vi.mocked(db.territory.findUnique).mock.calls[0]?.[0]
    expect(call?.include?.entrances).toMatchObject({
      where: { buildings: { some: { active: true } } },
    })
  })

  it("retourne null quand le territoire n'existe pas", async () => {
    vi.mocked(db.territory.findUnique).mockResolvedValue(null)

    const result = await findTerritoryWithHistory(db as never, 999, 1)

    expect(result).toBeNull()
  })
})
