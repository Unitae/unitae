import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

export async function toggleBuildingActive(
  db: TransactionClient,
  id: number,
  congregationId: number,
  active: boolean,
  actorId: number,
) {
  const building = await db.building.update({
    where: {
      id_congregationId: { id, congregationId },
    },
    data: { active },
  })
  audit({
    action: AuditAction.BuildingActiveChanged,
    congregationId,
    actorId,
    entityType: 'Building',
    entityId: id,
    metadata: { active },
  })
  return building
}
