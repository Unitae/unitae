import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { followZones } from './follow-zones.server'
import { recalculateEntranceAggregates, recalculateEntranceCentroid } from './update-buildings-in-entrance.server'

/**
 * Deletes a building with its survey: its figures, and the entrances only it had. An entrance it shared stays with the
 * others, its totals and its position recalculated.
 */
export async function deleteBuilding(db: TransactionClient, id: number, congregationId: number, actorId: number) {
  // Its entrances, and any other that still holds its figures.
  const concerned = { OR: [{ buildings: { some: { id } } }, { residentialData: { some: { buildingId: id } } }] }
  const building = await followZones(db, { congregationId, actorId, concerned }, async () => {
    const entrances = await db.buildingEntrance.findMany({
      where: { AND: [{ congregationId }, concerned] },
      select: { id: true, buildings: { where: { id: { not: id } }, select: { id: true } } },
    })
    await db.buildingResidentialData.deleteMany({ where: { buildingId: id, congregationId } })
    const deleted = await db.building.delete({ where: { id_congregationId: { id, congregationId } } })
    for (const entrance of entrances) {
      if (entrance.buildings.length === 0) {
        await db.buildingEntrance.delete({ where: { id_congregationId: { id: entrance.id, congregationId } } })
        continue
      }
      await recalculateEntranceAggregates(db, entrance.id, congregationId)
      await recalculateEntranceCentroid(db, entrance.id, congregationId)
    }
    return deleted
  })
  audit({ action: AuditAction.BuildingDeleted, congregationId, actorId, entityType: 'Building', entityId: id })
  return building
}
