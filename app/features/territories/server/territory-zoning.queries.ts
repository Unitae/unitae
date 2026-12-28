import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { zoneCorners } from '~/features/territories/model/territory-zone'
import type { Zoning } from '~/features/territories/model/zoning.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { listDrawnTerritories, listKindsMadeByZone } from './zone-membership.server'

/** For each of these kinds made by zone, what the editor draws: the territory's zone and its neighbours'. */
export async function getZoning(
  db: TransactionClient,
  congregationId: number,
  kinds: TerritoryKindKey[],
  /** The territory being edited; `null` while it is being created. */
  territoryId: number | null,
): Promise<Partial<Record<TerritoryKindKey, Zoning>>> {
  const byZone = await listKindsMadeByZone(db, congregationId)
  const zoning: Partial<Record<TerritoryKindKey, Zoning>> = {}
  for (const kind of kinds.filter(candidate => byZone.includes(candidate))) {
    const drawn = (await listDrawnTerritories(db, congregationId, kind)).map(territory => ({
      ...territory,
      zone: zoneCorners(territory.zone),
    }))
    zoning[kind] = {
      zone: drawn.find(territory => territory.id === territoryId)?.zone ?? null,
      neighbours: drawn.filter(territory => territory.id !== territoryId),
    }
  }
  return zoning
}
