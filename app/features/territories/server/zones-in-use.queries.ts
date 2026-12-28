import { Prisma } from '~/database/generated/client'
import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { type ZonePoint, zoneContains, zoneCorners } from '~/features/territories/model/territory-zone'
import type { TransactionClient } from '~/shared/infra/db.server'
import { isMadeByZone, listKindsMadeByZone } from './zone-membership.server'

/**
 * The zones that make the congregation's territories, by territory. A kind switched back to entrances keeps its zones
 * without using them, and a territory whose zone is still to draw keeps its list: neither is here.
 */
export type ZonesInUse = ReadonlyMap<number, ZonePoint[]>

export const NO_ZONES: ZonesInUse = new Map()

export async function listZonesInUse(db: TransactionClient, congregationId: number): Promise<ZonesInUse> {
  const kinds = await listKindsMadeByZone(db, congregationId)
  if (kinds.length === 0) return NO_ZONES
  const rows = await db.territory.findMany({
    where: { congregationId, type: { in: kinds }, zone: { not: Prisma.DbNull } },
    select: { id: true, zone: true },
  })
  return new Map(rows.map(row => [row.id, zoneCorners(row.zone as ZonePoint[])]))
}

/** The territories whose zone holds a place: those an address belongs to, whether or not anyone surveyed it. */
export function territoriesAround(zones: ZonesInUse, place: ZonePoint | null): number[] {
  return place == null ? [] : [...zones].filter(([, zone]) => zoneContains(zone, place)).map(([id]) => id)
}

export type TerritoryZoneState =
  /** Made of a list of entrances. */
  | { by: 'entrance' }
  /** Made by zone; `zone` is null until it is drawn, and the territory keeps its list. */
  | { by: 'zone'; zone: ZonePoint[] | null }

/** How one territory is made now, given the zone stored with it. */
export async function readZoneState(
  db: TransactionClient,
  congregationId: number,
  territory: { type: TerritoryKindKey | `${TerritoryKindKey}`; zone: unknown },
): Promise<TerritoryZoneState> {
  if (!(await isMadeByZone(db, congregationId, territory.type as TerritoryKindKey))) return { by: 'entrance' }
  return { by: 'zone', zone: territory.zone == null ? null : zoneCorners(territory.zone as ZonePoint[]) }
}

/** The territories made by zone whose zone is still to draw; null when no kind is made by zone. */
export async function zoneToDrawWhere(
  db: TransactionClient,
  congregationId: number,
): Promise<Prisma.TerritoryWhereInput | null> {
  const kinds = await listKindsMadeByZone(db, congregationId)
  return kinds.length === 0 ? null : { type: { in: kinds }, zone: { equals: Prisma.DbNull } }
}
