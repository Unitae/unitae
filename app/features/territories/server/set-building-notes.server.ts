import type { Building } from '~/database/generated/client'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

export async function setBuildingNotes(
  db: TransactionClient,
  buildingId: number,
  congregationId: number,
  { notes, actorId }: { notes: string; actorId: number },
): Promise<Building> {
  const building = await db.building.update({
    where: { id_congregationId: { id: buildingId, congregationId } },
    data: { notes },
  })
  audit({
    action: AuditAction.BuildingNotesUpdated,
    congregationId,
    actorId,
    entityType: 'Building',
    entityId: buildingId,
  })
  return building
}
