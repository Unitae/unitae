import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { followZones } from './follow-zones.server'
import { recalculateEntranceAggregates, recalculateEntranceCentroid } from './update-buildings-in-entrance.server'

/** Deletes a building. An entrance it shared stays with the others: its totals and its position follow. */
export async function deleteBuilding(db: TransactionClient, id: number, congregationId: number, actorId: number) {
  const concerned = { buildings: { some: { id } } }
  const building = await followZones(db, { congregationId, actorId, concerned }, async () => {
    const shared = await db.buildingEntrance.findMany({
      where: { congregationId, AND: [concerned, { buildings: { some: { id: { not: id } } } }] },
      select: { id: true },
    })
    const deleted = await db.building.delete({ where: { id_congregationId: { id, congregationId } } })
    for (const entrance of shared) {
      await recalculateEntranceAggregates(db, entrance.id, congregationId)
      await recalculateEntranceCentroid(db, entrance.id, congregationId)
    }
    return deleted
  })
  audit({ action: AuditAction.BuildingDeleted, congregationId, actorId, entityType: 'Building', entityId: id })
  return building
}
