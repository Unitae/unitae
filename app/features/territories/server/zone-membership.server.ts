import { Prisma, type TerritoryKindMode } from '~/database/generated/client'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { type ZonePoint, zoneBounds, zoneContains } from '~/features/territories/model/territory-zone'
import type { TransactionClient } from '~/shared/infra/db.server'
import { entranceKindForTerritoryType } from './buildings.server'
import { fitsKindClauses, type MapVisibilityContext } from './map-visibility'

// Each kind of advisory lock has its own number: 1_000_009 is the territory reminders.
const ZONE_LOCK = 1_000_010
const ZONE_MODE_LOCK = 1_000_011

/**
 * Lets one zone be saved, or entrances be placed, at a time in a congregation, until the transaction ends. Otherwise two
 * people drawing side by side would each miss the other's zone, and a building surveyed during a save could be left
 * out. Whatever writes territories, buildings or entrances before placing entrances takes it before its first write:
 * holding a row the other needs while waiting here would block both. `lockKindsMadeByZone` does so where needed.
 */
export async function lockZones(db: TransactionClient, congregationId: number): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${ZONE_LOCK}::int, ${congregationId}::int)`
}

/**
 * The kinds made by zone. Locks the zones when there is one, so a congregation that has none never waits. No mode
 * changes until the transaction ends: whatever changes one takes ZONE_MODE_LOCK for itself alone, then the zones.
 */
export async function lockKindsMadeByZone(db: TransactionClient, congregationId: number): Promise<TerritoryKindKey[]> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(${ZONE_MODE_LOCK}::int, ${congregationId}::int)`
  const kinds = await listKindsMadeByZone(db, congregationId)
  if (kinds.length > 0) await lockZones(db, congregationId)
  return kinds
}

/** How each kind's territories are made: by a list of entrances, or by a zone. */
export type KindModes = Partial<Record<TerritoryKindKey, TerritoryKindMode>>

/**
 * To call before the first write, instead of `lockKindsMadeByZone`, when modes may change. Returns the wanted modes that
 * differ from the stored ones: `setKindModes` writes those. The modes are only taken alone when one differs, so that a
 * save that changes none waits for nobody.
 */
export async function lockKindModes(
  db: TransactionClient,
  congregationId: number,
  wanted: KindModes,
): Promise<KindModes> {
  if (Object.keys(await changedModes(db, congregationId, wanted)).length === 0) {
    await lockKindsMadeByZone(db, congregationId)
    return {}
  }
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${ZONE_MODE_LOCK}::int, ${congregationId}::int)`
  await lockZones(db, congregationId)
  // Read again: someone else may have changed them while this waited.
  return changedModes(db, congregationId, wanted)
}

async function changedModes(db: TransactionClient, congregationId: number, wanted: KindModes): Promise<KindModes> {
  const byZone = new Set(await listKindsMadeByZone(db, congregationId))
  return Object.fromEntries(
    Object.entries(wanted).filter(([kind, mode]) => (mode === 'Zone') !== byZone.has(kind as TerritoryKindKey)),
  )
}

/** The kinds made by zone now, for a page to show: what writes goes through `lockKindsMadeByZone`. */
export async function listKindsMadeByZone(db: TransactionClient, congregationId: number): Promise<TerritoryKindKey[]> {
  const rows = await db.territoryKind.findMany({ where: { congregationId, mode: 'Zone' }, select: { key: true } })
  const keys = new Set(rows.map(row => row.key))
  return Object.values(TerritoryKindKey).filter(kind => keys.has(kind))
}

export interface EntranceMove {
  entranceId: number
  /** The territories of the kind it leaves. */
  from: number[]
  /** The territory whose zone takes it. Null when none does: it lies in no zone, or does not fit the kind. */
  to: number | null
}

export interface DrawnTerritory {
  id: number
  number: string
  zone: ZonePoint[]
}

/** The territories of a kind that have a zone, oldest first, whatever the kind's mode. */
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
  return rows.map(row => ({ ...row, zone: row.zone as ZonePoint[] }))
}

/** A kind with no row of its own is made by entrance, like a new one. */
export async function isMadeByZone(
  db: TransactionClient,
  congregationId: number,
  type: TerritoryKindKey,
): Promise<boolean> {
  const kind = await db.territoryKind.findFirst({ where: { key: type, congregationId }, select: { mode: true } })
  return kind?.mode === 'Zone'
}

/**
 * Puts entrances where the zones of a kind say they belong, and returns those that moved: the caller writes the audit
 * entry. Call it with every entrance whose place may have changed, in the transaction that changed it: a zone was drawn
 * over it, it was surveyed, moved or deactivated, or anything `fitsKindClauses` reads has changed.
 *
 * - An entrance that fits the kind goes to the territory whose zone holds it, and leaves any other of the kind, even
 *   one that has no zone yet. On a side two zones share, the older territory has it.
 * - Any other entrance leaves the territories that have a zone, and stays on those that have only a list.
 *
 * Does nothing for a kind made by entrance. Ids that no longer exist are ignored.
 */
export async function placeEntrancesInZones(
  db: TransactionClient,
  target: { congregationId: number; type: TerritoryKindKey; entranceIds: number[] },
  ctx: MapVisibilityContext,
): Promise<EntranceMove[]> {
  const { congregationId, type } = target
  if (target.entranceIds.length === 0) return []

  // Before reading the mode: a kind being switched to zones would be missed.
  await lockZones(db, congregationId)
  if (!(await isMadeByZone(db, congregationId, type))) return []

  const moves = await findEntranceMoves(db, target, await listDrawnTerritories(db, congregationId, type), ctx)
  await applyMoves(db, congregationId, moves)
  return moves
}

/**
 * The moves `placeEntrancesInZones` makes, without making them, for the zones given: those saved, or those there would
 * be with one more. They must come oldest territory first: the first that holds an entrance gets it.
 */
export async function findEntranceMoves(
  db: TransactionClient,
  target: { congregationId: number; type: TerritoryKindKey; entranceIds: number[] },
  zones: Pick<DrawnTerritory, 'id' | 'zone'>[],
  ctx: MapVisibilityContext,
): Promise<EntranceMove[]> {
  const { congregationId, type } = target
  const ids = [...new Set(target.entranceIds)]
  const drawn = zones.map(({ id, zone }) => ({ id, zone, bounds: zoneBounds(zone) }))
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

  return entrances.flatMap((entrance): EntranceMove[] => {
    const { latitude: lat, longitude: lng } = entrance
    const holder =
      fits.has(entrance.id) && lat != null && lng != null
        ? drawn.find(
            ({ zone, bounds: { south, north, west, east } }) =>
              lat >= south && lat <= north && lng >= west && lng <= east && zoneContains(zone, { lat, lng }),
          )
        : undefined
    const current = entrance.territories.map(territory => territory.id)
    const from = current.filter(id => (holder != null ? id !== holder.id : drawnIds.has(id)))
    const joins = holder != null && !current.includes(holder.id)
    return from.length > 0 || joins ? [{ entranceId: entrance.id, from, to: holder?.id ?? null }] : []
  })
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
