import { TerritoryAttributionKind } from '~/features/territories/model/territory-attribution-kind.type'
import { type KindKey, TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * How many days a new attribution runs before it is due back: what its type says. Phone work runs as long as the Phone
 * type says, on a door-to-door territory too, whether that type is turned on or not.
 */
export async function resolveDurationDays(
  db: TransactionClient,
  attributionType: TerritoryAttributionKind | `${TerritoryAttributionKind}`,
  territoryKind: KindKey,
  congregationId: number,
): Promise<number> {
  const key = attributionType === TerritoryAttributionKind.Phone ? TerritoryKindKey.Phone : territoryKind
  const kind = await db.territoryKind.findFirst({ where: { key, congregationId }, select: { durationDays: true } })
  if (kind == null) throw new NotFoundError('TerritoryKind')
  return kind.durationDays
}
