import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

import { assertGroundGiven, lockGroundMode, setTerritoryGround, type TerritoryGround } from './territory-ground.server'
import { assertTerritoryNumberFree } from './territory-number.server'

export type CreateTerritoryParams = {
  number: string
  type: TerritoryKindKey
  congregationId: number
  actorId: number
} & TerritoryGround

/**
 * Creates a territory with its entrances, or with its zone where the type is made by zone. The number must be free in
 * the congregation, and the entrances follow the editor's rule (see `setTerritoryEntrances`): any refusal leaves
 * nothing behind, the caller's transaction rolls back.
 */
export async function createTerritory(db: TransactionClient, params: CreateTerritoryParams) {
  const { type, congregationId, actorId } = params
  await lockGroundMode(db, params, params)
  assertGroundGiven(params)
  const number = params.number.trim()
  await assertTerritoryNumberFree(db, congregationId, number)

  const territory = await db.territory.create({ data: { number, type, congregationId } })
  const zone = await setTerritoryGround(db, { id: territory.id, type, congregationId, actorId }, params)

  audit({
    action: AuditAction.TerritoryCreated,
    congregationId,
    actorId,
    entityType: 'Territory',
    entityId: territory.id,
    ...(zone != null ? { metadata: { ...zone } } : {}),
  })

  return territory
}
