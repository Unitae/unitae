import type { KindKey } from '~/features/territories/model/territory-kind.type'
import { zoneCorners } from '~/features/territories/model/territory-zone'
import type { Zoning } from '~/features/territories/model/zoning.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { listDrawnTerritories, listKindsMadeByZone } from './zone-membership.server'

// A built-in type always has entrances to survey: those of homes or businesses.
const SURVEYED = [{ isBuiltIn: true }, { isSurveyed: true }]

/** For each of these kinds made by zone, what the editor draws: the territory's zone and its neighbours'. */
export async function getZoning(
  db: TransactionClient,
  congregationId: number,
  kinds: KindKey[],
  /** The territory being edited; `null` while it is being created. */
  territoryId: number | null,
): Promise<Partial<Record<KindKey, Zoning>>> {
  const byZone = await listKindsMadeByZone(db, congregationId)
  const surveyed = await db.territoryKind.findMany({
    where: { congregationId, key: { in: kinds }, OR: SURVEYED },
    select: { key: true },
  })
  const zoning: Partial<Record<KindKey, Zoning>> = {}
  for (const kind of kinds.filter(candidate => byZone.includes(candidate))) {
    const drawn = (await listDrawnTerritories(db, congregationId, kind)).map(territory => ({
      ...territory,
      zone: zoneCorners(territory.zone),
    }))
    zoning[kind] = {
      zone: drawn.find(territory => territory.id === territoryId)?.zone ?? null,
      neighbours: drawn.filter(territory => territory.id !== territoryId),
      surveyed: surveyed.some(({ key }) => key === kind),
    }
  }
  return zoning
}
