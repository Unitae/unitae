import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./follow-zones.server', () => ({
  followZones: (_db: unknown, _target: unknown, change: () => unknown) => change(),
}))

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    building: { delete: vi.fn() },
    buildingResidentialData: { deleteMany: vi.fn() },
    buildingEntrance: { findMany: vi.fn() },
  },
}))

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<object>()),
  audit: vi.fn(),
}))

const { deleteBuilding } = await import('./delete-building.server')
const { AuditAction, audit } = await import('~/shared/domain/audit.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.buildingEntrance.findMany).mockResolvedValue([])
})

describe('deleteBuilding', () => {
  it('returns the deleted building', async () => {
    const fake = { id: 4, name: 'Building A', congregationId: 1 }
    vi.mocked(db.building.delete).mockResolvedValue(fake as never)

    const result = await deleteBuilding(db as never, 4, 1, 9)

    expect(result).toEqual(fake)
  })

  it('passes the compound key to the delete call', async () => {
    vi.mocked(db.building.delete).mockResolvedValue({} as never)

    await deleteBuilding(db as never, 15, 6, 9)

    expect(db.building.delete).toHaveBeenCalledWith({
      where: {
        id_congregationId: { id: 15, congregationId: 6 },
      },
    })
  })
})

describe('deleteBuilding audit', () => {
  it('audits the deletion, by the actor, on the deleted building', async () => {
    vi.mocked(db.building.delete).mockResolvedValue({ id: 4, congregationId: 1 } as never)

    await deleteBuilding(db as never, 4, 1, 9)

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.BuildingDeleted,
        congregationId: 1,
        actorId: 9,
        entityType: 'Building',
        entityId: 4,
      }),
    )
  })
})
