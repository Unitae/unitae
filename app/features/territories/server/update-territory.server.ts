import { AuditAction, audit } from '~/shared/domain/audit.server'
import { ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

import { lockGroundMode, setTerritoryGround, type TerritoryGround } from './territory-ground.server'
import { assertTerritoryNumberFree } from './territory-number.server'

export type UpdateTerritoryParams = {
  /** A new number renames the territory; it must be free in the congregation. */
  number?: string
  notes: string
} & TerritoryGround

export async function updateTerritory(
  db: TransactionClient,
  id: number,
  congregationId: number,
  actorId: number,
  params: UpdateTerritoryParams,
) {
  const target = await db.territory.findUnique({
    where: { id_congregationId: { id, congregationId } },
    select: { id: true, kind: { select: { key: true } }, number: true },
  })
  if (target == null) {
    throw new ValidationError('territoryId', `Territory not found: ${id}`)
  }
  await lockGroundMode(db, { congregationId, type: target.kind.key }, params)

  // Only a change is checked: a number older data shares with another territory can still be saved as it is.
  const number = params.number?.trim()
  const renamed = number != null && number !== target.number
  if (renamed) await assertTerritoryNumberFree(db, congregationId, number, id)

  const zone = await setTerritoryGround(db, { id, type: target.kind.key, congregationId, actorId }, params)

  const territory = await db.territory.update({
    where: { id_congregationId: { id, congregationId } },
    data: { notes: params.notes, ...(renamed ? { number } : {}) },
  })

  audit({
    action: AuditAction.TerritoryUpdated,
    congregationId,
    actorId,
    entityType: 'Territory',
    entityId: id,
    ...(renamed || zone != null
      ? { metadata: { ...(renamed ? { number: { from: target.number, to: number } } : {}), ...zone } }
      : {}),
  })

  return territory
}
