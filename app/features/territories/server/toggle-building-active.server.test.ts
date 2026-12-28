import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./follow-zones.server', () => ({
  followZones: (_db: unknown, _target: unknown, change: () => unknown) => change(),
}))

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: { building: { update: vi.fn() } },
}))

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<object>()),
  audit: vi.fn(),
}))

const { toggleBuildingActive } = await import('./toggle-building-active.server')
const { AuditAction, audit } = await import('~/shared/domain/audit.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
})

describe('toggleBuildingActive', () => {
  it('sets active to true', async () => {
    const fake = { id: 1, active: true, congregationId: 1 }
    vi.mocked(db.building.update).mockResolvedValue(fake as never)

    const result = await toggleBuildingActive(db as never, 1, 1, true, 9)

    expect(result).toEqual(fake)
    expect(db.building.update).toHaveBeenCalledWith({
      where: {
        id_congregationId: { id: 1, congregationId: 1 },
      },
      data: { active: true },
    })
  })

  it('sets active to false', async () => {
    const fake = { id: 2, active: false, congregationId: 3 }
    vi.mocked(db.building.update).mockResolvedValue(fake as never)

    const result = await toggleBuildingActive(db as never, 2, 3, false, 9)

    expect(result).toEqual(fake)
    expect(db.building.update).toHaveBeenCalledWith({
      where: {
        id_congregationId: { id: 2, congregationId: 3 },
      },
      data: { active: false },
    })
  })
})

describe('toggleBuildingActive audit', () => {
  it('audits the change, by the actor, with the new state', async () => {
    vi.mocked(db.building.update).mockResolvedValue({ id: 2, active: false, congregationId: 3 } as never)

    await toggleBuildingActive(db as never, 2, 3, false, 9)

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.BuildingActiveChanged,
        congregationId: 3,
        actorId: 9,
        entityType: 'Building',
        entityId: 2,
        metadata: { active: false },
      }),
    )
  })
})
