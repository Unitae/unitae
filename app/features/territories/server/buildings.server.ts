import type { Prisma } from '~/database/generated/client'
import type { Bbox } from '~/features/territories/model/bbox.type'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import {
  availableForCreateWhere,
  type FreeEntranceFilters,
  freeEntranceFilterWhere,
  type MapVisibilityContext,
  mapVisibleWhere,
  zoneMapWhere,
} from '~/features/territories/server/map-visibility'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { AggregatedEntrance, Entrance } from '~/shared/types/entrance'

export const entranceKindForTerritoryType: Record<TerritoryKindKey, EntranceKind> = {
  [TerritoryKindKey.Classical]: EntranceKind.Residential,
  [TerritoryKindKey.Phone]: EntranceKind.Residential,
  [TerritoryKindKey.Commerces]: EntranceKind.Commerce,
  [TerritoryKindKey.Hotel]: EntranceKind.Hotel,
  [TerritoryKindKey.Univ]: EntranceKind.Campus,
}

export type BboxEntranceStatus = 'in-this-territory' | 'available' | 'on-other-territory'

export type BboxEntrance = {
  id: number
  latitude: number
  longitude: number
  kind: EntranceKind
  shopKind: string
  homes: number
  phones: number
  liberals: number
  address: { number: string; street: string; zip: string }
  buildingId: number
  status: BboxEntranceStatus
  otherTerritory: { id: number; number: string } | null
  // Access data — populated for residential entrances so the popup can render badges
  // (intercom / digicode / doorbell / open-early / mailbox-open / PMR).
  access: number | null
  accesses: { type: number }[]
  isPMR: boolean | null
  isOpenEarly: boolean | null
  isMailboxOpen: boolean | null
  // Last prospection date of the primary building. Serialised as ISO string so the
  // JSON round-trip keeps it as a plain string on the client (Date objects don't
  // survive JSON.stringify → JSON.parse).
  prospectionDate: string | null
}

export function aggregateEntrance(entrance: Entrance): AggregatedEntrance {
  return {
    ...entrance,
    street: entrance.buildings[0].street,
    zip: entrance.buildings[0].zip,
    number: entrance.buildings.map(building => building.number).join(', '),
    homes: entrance.homes ?? 0,
    phones: entrance.phones ?? 0,
    liberals: entrance.liberals ?? 0,
    entranceNotes: entrance.notes,
  }
}

export async function getZips(db: TransactionClient, congregationId: number, territoryType?: TerritoryKindKey) {
  const selectors: Prisma.BuildingWhereInput = { active: true, congregationId }

  if (territoryType != null) {
    selectors.entrances = {
      some: {
        territories: {
          every: {
            type: territoryType,
          },
        },
      },
    }
  }

  return await db.building.groupBy({ by: 'zip', where: selectors })
}

async function queryEntrancesInBbox(
  db: TransactionClient,
  where: Prisma.BuildingEntranceWhereInput,
  territoryType: TerritoryKindKey,
  matchesThisTerritory: (row: { territories: { id: number; number: string }[] }) => {
    inThisTerritory: boolean
    otherTerritory: { id: number; number: string } | null
  },
  limit: number,
): Promise<{ entrances: BboxEntrance[]; truncated: boolean; total: number | null }> {
  const rows = await db.buildingEntrance.findMany({
    where,
    include: {
      territories: { where: { type: territoryType }, select: { id: true, number: true } },
      buildings: { take: 1, select: { id: true, number: true, street: true, zip: true, prospectionDate: true } },
      accesses: { orderBy: { position: 'asc' as const }, select: { type: true } },
    },
    take: limit + 1,
  })

  const truncated = rows.length > limit
  const sliced = truncated ? rows.slice(0, limit) : rows
  const total = truncated ? await db.buildingEntrance.count({ where }) : null

  const entrances: BboxEntrance[] = sliced
    .filter(row => row.latitude != null && row.longitude != null && row.buildings[0] != null)
    .map(row => {
      const { inThisTerritory, otherTerritory } = matchesThisTerritory(row)
      const status: BboxEntranceStatus = inThisTerritory
        ? 'in-this-territory'
        : otherTerritory != null
          ? 'on-other-territory'
          : 'available'
      const building = row.buildings[0]
      return {
        id: row.id,
        // biome-ignore lint/style/noNonNullAssertion: filtered above
        latitude: row.latitude!,
        // biome-ignore lint/style/noNonNullAssertion: filtered above
        longitude: row.longitude!,
        kind: row.kind,
        shopKind: row.shopKind,
        homes: row.homes ?? 0,
        phones: row.phones ?? 0,
        liberals: row.liberals ?? 0,
        address: { number: building.number, street: building.street, zip: building.zip },
        buildingId: building.id,
        status,
        otherTerritory: otherTerritory != null ? { id: otherTerritory.id, number: otherTerritory.number } : null,
        access: row.access,
        accesses: row.accesses.map(a => ({ type: a.type })),
        isPMR: row.isPMR,
        isOpenEarly: row.isOpenEarly,
        isMailboxOpen: row.isMailboxOpen,
        prospectionDate: building.prospectionDate?.toISOString() ?? null,
      }
    })

  return { entrances, truncated, total }
}

export function getEntrancesInBbox(
  db: TransactionClient,
  congregationId: number,
  /** The territory being edited; `null` while the editor creates one. */
  territoryId: number | null,
  territoryType: TerritoryKindKey,
  bbox: Bbox,
  { byZone = false, ...ctx }: MapVisibilityContext & { byZone?: boolean },
  limit = 1500,
): Promise<{ entrances: BboxEntrance[]; truncated: boolean; total: number | null }> {
  const where = {
    congregationId,
    kind: entranceKindForTerritoryType[territoryType],
    latitude: { gte: bbox.swLat, lte: bbox.neLat },
    longitude: { gte: bbox.swLng, lte: bbox.neLng },
    ...(byZone ? zoneMapWhere : mapVisibleWhere)(territoryType, territoryId, ctx),
  } satisfies Prisma.BuildingEntranceWhereInput

  return queryEntrancesInBbox(
    db,
    where,
    territoryType,
    row => {
      const inThisTerritory = territoryId != null && row.territories.some(t => t.id === territoryId)
      const otherTerritory = row.territories.find(t => t.id !== territoryId) ?? null
      return { inThisTerritory, otherTerritory }
    },
    limit,
  )
}

/**
 * Total number of entrances that would be eligible for a new territory of the given kind,
 * ignoring any bbox. Also reports how many of them lack coordinates and therefore never
 * show up on the map — the map's "N sur M · X sans coordonnées" hint uses both numbers.
 */
export async function countAvailableEntrances(
  db: TransactionClient,
  congregationId: number,
  kind: TerritoryKindKey,
  ctx: MapVisibilityContext,
  filters: FreeEntranceFilters = {},
): Promise<{ total: number; withoutCoordinates: number }> {
  const baseWhere = {
    congregationId,
    kind: entranceKindForTerritoryType[kind],
    AND: [availableForCreateWhere(kind, ctx), freeEntranceFilterWhere(filters)],
  } satisfies Prisma.BuildingEntranceWhereInput

  const total = await db.buildingEntrance.count({ where: baseWhere })
  const withoutCoordinates = await db.buildingEntrance.count({
    where: { ...baseWhere, OR: [{ latitude: null }, { longitude: null }] },
  })

  return { total, withoutCoordinates }
}

export function getAvailableEntrancesInBbox(
  db: TransactionClient,
  congregationId: number,
  kind: TerritoryKindKey,
  bbox: Bbox,
  ctx: MapVisibilityContext,
  filters: FreeEntranceFilters = {},
  limit = 1500,
): Promise<{ entrances: BboxEntrance[]; truncated: boolean; total: number | null }> {
  const where = {
    congregationId,
    kind: entranceKindForTerritoryType[kind],
    latitude: { gte: bbox.swLat, lte: bbox.neLat },
    longitude: { gte: bbox.swLng, lte: bbox.neLng },
    AND: [availableForCreateWhere(kind, ctx), freeEntranceFilterWhere(filters)],
  } satisfies Prisma.BuildingEntranceWhereInput

  return queryEntrancesInBbox(
    db,
    where,
    kind,
    row => ({ inThisTerritory: false, otherTerritory: row.territories[0] ?? null }),
    limit,
  )
}
