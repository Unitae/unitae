import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    territoryKind: { findMany: vi.fn(), findFirst: vi.fn() },
    territory: { groupBy: vi.fn() },
  },
}))

const { getKindAllowedRoleIds, listTerritoryKindsWithRoles } = await import('./territory-kinds.queries')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.territory.groupBy).mockResolvedValue([] as never)
})

describe('listTerritoryKindsWithRoles', () => {
  it('flattens the join rows into a role-id list per kind', async () => {
    vi.mocked(db.territoryKind.findMany).mockResolvedValue([
      {
        id: 1,
        key: 'Classical',
        name: null,
        isBuiltIn: true,
        mode: 'Zone',
        allowedRoles: [],
        _count: { territories: 5, entrances: 0 },
      },
      {
        id: 2,
        key: 'Phone',
        name: null,
        isBuiltIn: true,
        mode: 'Entrance',
        allowedRoles: [{ roleId: 8 }, { roleId: 3 }],
        _count: { territories: 0, entrances: 0 },
      },
    ] as never)
    vi.mocked(db.territory.groupBy)
      .mockResolvedValueOnce([{ kindId: 1, _count: 2 }] as never)
      .mockResolvedValueOnce([{ kindId: 1, _count: 4 }] as never)

    const result = await listTerritoryKindsWithRoles(db, 4)

    expect(result).toEqual([
      {
        id: 1,
        key: 'Classical',
        name: null,
        isBuiltIn: true,
        mode: 'Zone',
        zones: { drawn: 2, missing: 3 },
        out: 4,
        surveyed: 0,
        allowedRoleIds: [],
      },
      {
        id: 2,
        key: 'Phone',
        name: null,
        isBuiltIn: true,
        mode: 'Entrance',
        zones: { drawn: 0, missing: 0 },
        out: 0,
        surveyed: 0,
        allowedRoleIds: [8, 3],
      },
    ])
  })

  it('gives the types of the congregation after the built-in ones, with the entrances surveyed for each', async () => {
    const kind = (id: number, key: string, isBuiltIn: boolean, entrances: number) => ({
      id,
      key,
      name: isBuiltIn ? null : key,
      isBuiltIn,
      allowedRoles: [],
      _count: { territories: 0, entrances },
    })
    vi.mocked(db.territoryKind.findMany).mockResolvedValue([
      kind(4, 'hostel', false, 6),
      kind(3, 'Commerces', true, 0),
      kind(1, 'Classical', true, 0),
    ] as never)

    const result = await listTerritoryKindsWithRoles(db, 4)

    expect(result.map(({ key, surveyed }) => [key, surveyed])).toEqual([
      ['Classical', 0],
      ['Commerces', 0],
      ['hostel', 6],
    ])
  })

  it('scopes the query to the congregation', async () => {
    vi.mocked(db.territoryKind.findMany).mockResolvedValue([] as never)

    await listTerritoryKindsWithRoles(db, 12)

    expect(db.territoryKind.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { congregationId: 12 } }))
  })
})

describe('getKindAllowedRoleIds', () => {
  it('returns the role ids configured for the kind', async () => {
    vi.mocked(db.territoryKind.findFirst).mockResolvedValue({
      allowedRoles: [{ roleId: 5 }, { roleId: 6 }],
    } as never)

    expect(await getKindAllowedRoleIds(db, 'Phone', 4)).toEqual([5, 6])
  })

  it('returns an empty list when the kind has no restriction', async () => {
    vi.mocked(db.territoryKind.findFirst).mockResolvedValue({ allowedRoles: [] } as never)

    expect(await getKindAllowedRoleIds(db, 'Classical', 4)).toEqual([])
  })

  it('refuses an unknown kind: an empty list would open it to everyone', async () => {
    vi.mocked(db.territoryKind.findFirst).mockResolvedValue(null as never)

    await expect(getKindAllowedRoleIds(db, 'castle', 4)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
