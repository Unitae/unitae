import type { KindKey } from '~/features/territories/model/territory-kind.type'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import { ConflictError, NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { deleteAllOfKind } from './attribution.aggregate'
import { deleteCampaign } from './campaign.aggregate'
import { countCampaignReferences } from './campaign-progress.queries'
import { findTerritoryKind } from './territory-kinds.queries'
import { lockKinds } from './zone-membership.server'

/** A campaign that isn't over covers only the territories of the type. */
export class KindInCampaignError extends ConflictError {
  constructor(readonly campaign: string) {
    super('territory_kind_only_in_campaign')
  }
}

/**
 * Removes a type of the congregation with everything that is only its own: its territories, those out included, every
 * attribution they ever had, its entrances in the building survey and its roles. The buildings stay. Nothing brings it
 * back, so what went is counted in the audit log, in the same transaction.
 */
export async function removeTerritoryKind(
  db: TransactionClient,
  { congregationId, actorId }: { congregationId: number; actorId: number },
  key: KindKey,
): Promise<void> {
  // Before anything is read: a territory or an entrance saved meanwhile would keep the type from going.
  await lockKinds(db, congregationId)
  const kind = await findTerritoryKind(db, congregationId, key)
  if (kind == null) throw new NotFoundError('TerritoryKind')
  if (kind.isBuiltIn) throw new ConflictError('territory_kind_built_in')

  const emptied = await campaignsOnlyOn(db, congregationId, kind.id)
  const going = emptied.find(campaign => campaign.endedAt == null)
  if (going != null) throw new KindInCampaignError(going.name)

  const attributions = await deleteAllOfKind(db, kind.id, congregationId)
  for (const { id } of emptied) {
    if ((await countCampaignReferences(db, id, congregationId)) === 0) {
      await deleteCampaign(db, id, congregationId, actorId)
    }
  }
  const { count: territories } = await db.territory.deleteMany({ where: { congregationId, kindId: kind.id } })
  const { count: entrances } = await db.buildingEntrance.deleteMany({
    where: { congregationId, territoryKindId: kind.id },
  })
  await db.territoryKind.delete({ where: { id_congregationId: { id: kind.id, congregationId } } })

  await auditInTransaction(db, {
    action: AuditAction.TerritoryKindRemoved,
    congregationId,
    actorId,
    entityType: 'TerritoryKind',
    entityId: kind.id,
    metadata: { key, name: kind.name, letter: kind.letter, territories, attributions, entrances },
  })
}

/**
 * The campaigns that name territories, all of this type. A campaign that names none covers every territory: left
 * without its own, one of these would spread to the whole congregation.
 */
function campaignsOnlyOn(db: TransactionClient, congregationId: number, kindId: number) {
  return db.campaign.findMany({
    where: { congregationId, scope: { some: {}, every: { territory: { kindId } } } },
    select: { id: true, name: true, endedAt: true },
    orderBy: { id: 'asc' },
  })
}
