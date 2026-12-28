import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { followZones } from './follow-zones.server'

export async function toggleBuildingActive(
  db: TransactionClient,
  id: number,
  congregationId: number,
  active: boolean,
  actorId: number,
) {
  const concerned = { buildings: { some: { id } } }
  const building = await followZones(db, { congregationId, actorId, concerned }, () =>
    db.building.update({
      where: {
        id_congregationId: { id, congregationId },
      },
      data: { active },
    }),
  )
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
