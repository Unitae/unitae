import {
  closeZone,
  type ZonePoint,
  zoneBounds,
  zoneProblem,
  zonesOverlap,
} from '~/features/territories/model/territory-zone'
import { AuditAction, audit } from '~/shared/domain/audit.server'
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
  actorId: number
}

/**
 * Gives a territory its zone, drawn or redrawn, and with it the entrances inside that fit its type (see
 * `placeEntrancesInZones`). What a redrawn zone leaves out goes, to the neighbour when it lies on a side they shared.
 * Returns the entrances that moved. A refusal throws before anything is written.
 */
export async function saveTerritoryZone(
  db: TransactionClient,
  { territoryId, zone, congregationId, actorId }: SaveTerritoryZoneParams,
  ctx: MapVisibilityContext,
): Promise<EntranceMove[]> {
  const problem = zoneProblem(zone)
  if (problem != null) throw new ValidationError('zone', problem)

  await lockZones(db, congregationId)

  const territory = await db.territory.findUnique({
    where: { id_congregationId: { id: territoryId, congregationId } },
    select: { type: true, zone: true, entrances: { select: { id: true } } },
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

  const { south, north, west, east } = zoneBounds(ring)
  const around = await db.buildingEntrance.findMany({
    where: {
      congregationId,
      kind: entranceKindForTerritoryType[territory.type],
      latitude: { gte: south, lte: north },
      longitude: { gte: west, lte: east },
    },
    select: { id: true },
  })
  const entranceIds = [...around, ...territory.entrances].map(entrance => entrance.id)
  const moves = await placeEntrancesInZones(db, { congregationId, type: territory.type, entranceIds }, ctx)

  const entered = moves.filter(move => move.to === territoryId)
  audit({
    action: AuditAction.TerritoryUpdated,
    congregationId,
    actorId,
    entityType: 'Territory',
    entityId: territoryId,
    metadata: {
      zone: territory.zone == null ? 'drawn' : 'redrawn',
      entered: entered.length,
      left: moves.filter(move => move.from.includes(territoryId)).length,
      takenFromTerritoryIds: [...new Set(entered.flatMap(move => move.from))],
    },
  })

  return moves
}
