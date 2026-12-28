import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import {
  closeZone,
  type ZonePoint,
  zoneBounds,
  zoneProblem,
  zonesOverlap,
} from '~/features/territories/model/territory-zone'
import { ConflictError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { entranceKindForTerritoryType } from './buildings.server'
import type { MapVisibilityContext } from './map-visibility'
import {
  type EntranceMove,
  isMadeByZone,
  listDrawnTerritories,
  lockZones,
  placeEntrancesInZones,
} from './zone-membership.server'

/** The zone holds ground of other territories of its type: nothing is saved, and these are named. */
export class ZoneOverlapError extends ConflictError {
  constructor(public readonly territories: { id: number; number: string }[]) {
    super('zone_overlap')
  }
}

export interface SaveTerritoryZoneParams {
  territoryId: number
  zone: ZonePoint[]
  congregationId: number
}

/** What saving a zone did, for the audit entry of the territory that holds it. */
export interface ZoneSummary {
  zone: 'drawn' | 'redrawn'
  entered: number
  left: number
  takenFromTerritoryIds: number[]
}

/**
 * Gives a territory its zone, drawn or redrawn, and with it the entrances inside that fit its type (see
 * `placeEntrancesInZones`). What a redrawn zone leaves out goes, to the neighbour when it lies on a side they shared.
 * Returns the entrances that moved, and the summary the caller records with the rest of its change. A refusal throws
 * before anything is written here.
 */
export async function saveTerritoryZone(
  db: TransactionClient,
  { territoryId, zone, congregationId }: SaveTerritoryZoneParams,
  ctx: MapVisibilityContext,
): Promise<{ moves: EntranceMove[]; summary: ZoneSummary }> {
  const problem = zoneProblem(zone)
  if (problem != null) throw new ValidationError('zone', problem)

  await lockZones(db, congregationId)

  const territory = await db.territory.findUnique({
    where: { id_congregationId: { id: territoryId, congregationId } },
    select: { type: true, zone: true },
  })
  if (territory == null) throw new NotFoundError('Territory')
  if (!(await isMadeByZone(db, congregationId, territory.type))) {
    throw new ConflictError('territory_kind_not_by_zone')
  }

  const ring = closeZone(zone)
  const drawn = await listDrawnTerritories(db, congregationId, territory.type)
  const overlapped = drawn.filter(other => other.id !== territoryId && zonesOverlap(ring, other.zone))
  if (overlapped.length > 0) throw new ZoneOverlapError(overlapped.map(({ id, number }) => ({ id, number })))

  await db.territory.update({
    where: { id_congregationId: { id: territoryId, congregationId } },
    data: { zone: ring },
  })

  const entranceIds = await listEntrancesConcerned(db, {
    territoryId,
    type: territory.type,
    zone: ring,
    congregationId,
  })
  const moves = await placeEntrancesInZones(db, { congregationId, type: territory.type, entranceIds }, ctx)

  const entered = moves.filter(move => move.to === territoryId)
  return {
    moves,
    summary: {
      zone: territory.zone == null ? 'drawn' : 'redrawn',
      entered: entered.length,
      left: moves.filter(move => move.from.includes(territoryId)).length,
      takenFromTerritoryIds: [...new Set(entered.flatMap(move => move.from))],
    },
  }
}

/** The entrances a zone may move: those around it, and those the territory holds. */
export async function listEntrancesConcerned(
  db: TransactionClient,
  target: { territoryId: number | null; type: TerritoryKindKey; zone: ZonePoint[]; congregationId: number },
): Promise<number[]> {
  const { south, north, west, east } = zoneBounds(target.zone)
  const around = {
    kind: entranceKindForTerritoryType[target.type],
    latitude: { gte: south, lte: north },
    longitude: { gte: west, lte: east },
  }
  const held = target.territoryId == null ? [] : [{ territories: { some: { id: target.territoryId } } }]
  const rows = await db.buildingEntrance.findMany({
    where: { congregationId: target.congregationId, OR: [around, ...held] },
    select: { id: true },
  })
  return rows.map(row => row.id)
}
