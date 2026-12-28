import { Prisma } from '~/database/generated/client'
import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { type ZonePoint, zoneContains } from '~/features/territories/model/territory-zone'
import type { TransactionClient } from '~/shared/infra/db.server'
import { entranceKindForTerritoryType } from './buildings.server'
import { fitsKindClauses, type MapVisibilityContext } from './map-visibility'

// Namespace of the advisory lock below.
const ZONE_LOCK = 1_000_010

/**
 * One change of zones or of what they hold at a time in a congregation, until the transaction ends. Otherwise two people
 * drawing side by side would each miss the other's zone, and a building surveyed meanwhile would miss both.
 */
export async function lockZones(db: TransactionClient, congregationId: number): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${ZONE_LOCK}::int, ${congregationId}::int)`
}

export interface EntranceMove {
  entranceId: number
  /** The territories of the kind it leaves. */
  from: number[]
  /** The territory whose zone it is in now, or null when it is in none. */
  to: number | null
}

export interface DrawnTerritory {
  id: number
  number: string
  zone: ZonePoint[]
}

/** The territories of a kind that have a zone, oldest first. */
export async function listDrawnTerritories(
  db: TransactionClient,
  congregationId: number,
  type: TerritoryKindKey,
): Promise<DrawnTerritory[]> {
  const rows = await db.territory.findMany({
    where: { congregationId, type, zone: { not: Prisma.DbNull } },
    select: { id: true, number: true, zone: true },
    orderBy: { id: 'asc' },
  })
  return rows.map(row => ({ ...row, zone: row.zone as unknown as ZonePoint[] }))
}

export async function isMadeByZone(
  db: TransactionClient,
  congregationId: number,
  type: TerritoryKindKey,
): Promise<boolean> {
  const kind = await db.territoryKind.findFirst({ where: { key: type, congregationId }, select: { mode: true } })
  return kind?.mode === 'Zone'
}

/**
 * Puts entrances where the zones of a kind say they belong, and returns those that moved. Call it with every entrance
 * whose place may have changed: a zone was drawn over it, or it was surveyed, moved, deactivated.
 *
 * - An entrance that fits the kind goes to the territory whose zone holds it, and leaves any other of the kind, even
 *   one that has no zone yet. On a side two zones share, the older territory has it.
 * - Any other entrance leaves the territories that have a zone. One that still has only a list keeps it.
 *
 * Does nothing for a kind made by entrance.
 */
export async function placeEntrancesInZones(
  db: TransactionClient,
  target: { congregationId: number; type: TerritoryKindKey; entranceIds: number[] },
  ctx: MapVisibilityContext,
): Promise<EntranceMove[]> {
  const { congregationId, type } = target
  const ids = [...new Set(target.entranceIds)]
  if (ids.length === 0 || !(await isMadeByZone(db, congregationId, type))) return []

  await lockZones(db, congregationId)
  const drawn = await listDrawnTerritories(db, congregationId, type)
  const entrances = await db.buildingEntrance.findMany({
    where: { id: { in: ids }, congregationId },
    select: {
      id: true,
      latitude: true,
      longitude: true,
      territories: { where: { type, congregationId }, select: { id: true }, orderBy: { id: 'asc' } },
    },
    orderBy: { id: 'asc' },
  })
  const fitting = await db.buildingEntrance.findMany({
    where: {
      id: { in: ids },
      congregationId,
      kind: entranceKindForTerritoryType[type],
      AND: fitsKindClauses(type, ctx),
    },
    select: { id: true },
  })
  const fits = new Set(fitting.map(entrance => entrance.id))
  const drawnIds = new Set(drawn.map(territory => territory.id))

  const moves = entrances.flatMap((entrance): EntranceMove[] => {
    const { latitude: lat, longitude: lng } = entrance
    const holder =
      fits.has(entrance.id) && lat != null && lng != null
        ? drawn.find(territory => zoneContains(territory.zone, { lat, lng }))
        : undefined
    const current = entrance.territories.map(territory => territory.id)
    const from = current.filter(id => (holder != null ? id !== holder.id : drawnIds.has(id)))
    const joins = holder != null && !current.includes(holder.id)
    return from.length > 0 || joins ? [{ entranceId: entrance.id, from, to: holder?.id ?? null }] : []
  })

  await applyMoves(db, congregationId, moves)
  return moves
}

async function applyMoves(db: TransactionClient, congregationId: number, moves: EntranceMove[]) {
  const changes = new Map<number, { connect: { id: number }[]; disconnect: { id: number }[] }>()
  const changesOf = (territoryId: number) => {
    const known = changes.get(territoryId) ?? { connect: [], disconnect: [] }
    changes.set(territoryId, known)
    return known
  }
  for (const { entranceId, from, to } of moves) {
    for (const territoryId of from) changesOf(territoryId).disconnect.push({ id: entranceId })
    if (to != null) changesOf(to).connect.push({ id: entranceId })
  }

  for (const [id, entrances] of changes) {
    await db.territory.update({ where: { id_congregationId: { id, congregationId } }, data: { entrances } })
  }
}
