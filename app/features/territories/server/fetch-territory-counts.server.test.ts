import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    territory: { count: vi.fn() },
    territoryKind: { findMany: vi.fn() },
  },
}))

const { fetchTerritoryCounts, countTerritoriesExistingBefore } = await import('./fetch-territory-counts.server')
const { getTotalTerritoryCount } = await import('./territory-count-by-type.type')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
})

describe('fetchTerritoryCounts', () => {
  it('retourne les compteurs par type', async () => {
    vi.mocked(db.territoryKind.findMany).mockResolvedValue([
      { id: 3, key: TerritoryKindKey.Commerces, name: null, _count: { territories: 5 } },
      { id: 9, key: '6f1d2a34-hostel', name: 'Foyers', _count: { territories: 2 } },
      { id: 1, key: TerritoryKindKey.Classical, name: null, _count: { territories: 30 } },
    ] as never)

    const result = await fetchTerritoryCounts(db, 1, [
      TerritoryKindKey.Classical,
      TerritoryKindKey.Commerces,
      '6f1d2a34-hostel',
    ])

    expect(result).toEqual([
      { kind: { key: TerritoryKindKey.Classical, name: null }, count: 30 },
      { kind: { key: TerritoryKindKey.Commerces, name: null }, count: 5 },
      { kind: { key: '6f1d2a34-hostel', name: 'Foyers' }, count: 2 },
    ])
    expect(vi.mocked(db.territoryKind.findMany).mock.calls[0][0]?.where).toEqual({
      congregationId: 1,
      key: { in: [TerritoryKindKey.Classical, TerritoryKindKey.Commerces, '6f1d2a34-hostel'] },
      territories: { some: { congregationId: 1 } },
    })
  })

  it('fonctionne sans filtre de types', async () => {
    vi.mocked(db.territoryKind.findMany).mockResolvedValue([
      { id: 1, key: TerritoryKindKey.Classical, name: null, _count: { territories: 20 } },
    ] as never)

    const result = await fetchTerritoryCounts(db, 1)

    expect(result).toEqual([{ kind: { key: TerritoryKindKey.Classical, name: null }, count: 20 }])
  })
})

describe('countTerritoriesExistingBefore', () => {
  it('counts territories with createdAt <= cutoff', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(3)

    const cutoff = new Date(2025, 7, 31)
    const result = await countTerritoriesExistingBefore(db, 1, cutoff)

    expect(result).toBe(3)
    const where = vi.mocked(db.territory.count).mock.calls[0][0]?.where
    expect(where?.createdAt).toEqual({ lte: cutoff })
  })

  it('applies the kind filter when provided', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(0)

    await countTerritoriesExistingBefore(db, 1, new Date(2025, 7, 31), [TerritoryKindKey.Classical])

    const where = vi.mocked(db.territory.count).mock.calls[0][0]?.where
    expect(where?.kind).toEqual({ key: { in: [TerritoryKindKey.Classical] } })
  })

  it('omits the kind filter when the array is empty', async () => {
    vi.mocked(db.territory.count).mockResolvedValue(0)

    await countTerritoriesExistingBefore(db, 1, new Date(2025, 7, 31), [])

    const where = vi.mocked(db.territory.count).mock.calls[0][0]?.where
    expect(where).not.toHaveProperty('kind')
  })
})

describe('getTotalTerritoryCount', () => {
  it('retourne la somme des compteurs', () => {
    const counts = [
      { kind: { key: TerritoryKindKey.Classical, name: null }, count: 30 },
      { kind: { key: TerritoryKindKey.Commerces, name: null }, count: 5 },
    ]
    expect(getTotalTerritoryCount(counts)).toBe(35)
  })

  it('retourne 0 pour un tableau vide', () => {
    expect(getTotalTerritoryCount([])).toBe(0)
  })
})
