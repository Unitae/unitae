import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: {
    building: { update: vi.fn() },
  },
}))

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<object>()),
  audit: vi.fn(),
}))

const { setBuildingNotes } = await import('./set-building-notes.server')
const { AuditAction, audit } = await import('~/shared/domain/audit.server')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

beforeEach(() => {
  vi.resetAllMocks()
})

describe('setBuildingNotes', () => {
  it('met à jour les notes internes du bâtiment', async () => {
    const fakeBuilding = { id: 1, notes: 'Nouvelle note' }
    vi.mocked(db.building.update).mockResolvedValue(fakeBuilding as never)

    const result = await setBuildingNotes(db, 1, 42, { notes: 'Nouvelle note', actorId: 9 })
    expect(result).toEqual(fakeBuilding)
    expect(db.building.update).toHaveBeenCalledWith({
      where: { id_congregationId: { id: 1, congregationId: 42 } },
      data: { notes: 'Nouvelle note' },
    })
  })
})

describe('setBuildingNotes audit', () => {
  it('audits the note change, by the actor, on the building', async () => {
    vi.mocked(db.building.update).mockResolvedValue({ id: 1, notes: 'Note' } as never)

    await setBuildingNotes(db, 1, 42, { notes: 'Note', actorId: 9 })

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.BuildingNotesUpdated,
        congregationId: 42,
        actorId: 9,
        entityType: 'Building',
        entityId: 1,
      }),
    )
  })
})
