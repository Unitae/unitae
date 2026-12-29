import { Prisma } from '~/database/generated/client'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import { getBoolSetting } from '~/shared/domain/settings.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { entranceKindForTerritoryType } from './buildings.server'
import { type EntranceMove, lockKindsMadeByZone, placeEntrancesInZones } from './zone-membership.server'

interface ZoneFollower {
  congregationId: number
  actorId: number
}

/**
 * Runs a change to buildings or entrances, then puts the entrances it concerns where the zones say they belong. Every
 * service that changes what decides an entrance's place goes through this: its position, survey, way in or phones, the
 * buildings it has and whether they are active, or a territory deleted. Two exceptions: a building just created or
 * synchronised has no survey, so no zone takes it; an import calls `followZonesEverywhere` once.
 *
 * `concerned` picks those entrances. It is read before the change and again after it, so one that is created, split off
 * or left behind is followed too. Where a kind is made by zone, such changes run one at a time in a congregation.
 */
export async function followZones<T>(
  db: TransactionClient,
  { congregationId, actorId, concerned }: ZoneFollower & { concerned: Prisma.BuildingEntranceWhereInput },
  change: () => Promise<T>,
): Promise<T> {
  // Before the change: it would otherwise hold a building or an entrance while waiting for a zone being saved, which
  // waits for that same row.
  const kinds = await lockKindsMadeByZone(db, congregationId)
  if (kinds.length === 0) return change()

  const read = async () => {
    const rows = await db.buildingEntrance.findMany({
      where: { AND: [{ congregationId }, concerned] },
      select: { id: true },
    })
    return rows.map(row => row.id)
  }
  const before = await read()
  const result = await change()
  const moves = await place(db, { congregationId, kinds, entranceIds: [...before, ...(await read())] })
  await auditMoves(db, moves, { congregationId, actorId })
  return result
}

/**
 * Puts the entrances of every kind made by zone where the zones say they belong, or those `where` picks: a setting
 * changed what the zones take, a kind is made by zone again, or an archive was imported. `only` leaves the other kinds as
 * they are. In batches, to keep each statement small.
 */
export async function followZonesEverywhere(
  db: TransactionClient,
  {
    congregationId,
    actorId,
    where = {},
    only,
    batchSize = 1000,
  }: ZoneFollower & { where?: Prisma.BuildingEntranceWhereInput; only?: TerritoryKindKey[]; batchSize?: number },
): Promise<void> {
  const byZone = await lockKindsMadeByZone(db, congregationId)
  // A kind none of whose zones is drawn takes nothing, and leaves its lists alone.
  const drawn = await db.territory.groupBy({
    by: ['type'],
    where: { congregationId, type: { in: only ?? byZone }, zone: { not: Prisma.DbNull } },
  })
  const kinds = byZone.filter(kind => drawn.some(({ type }) => type === kind))
  if (kinds.length === 0) return

  const entranceKinds = [...new Set(kinds.map(kind => entranceKindForTerritoryType[kind]))]
  const moves: EntranceMove[] = []
  let last = 0
  while (true) {
    const batch = await db.buildingEntrance.findMany({
      where: { AND: [{ congregationId, kind: { in: entranceKinds }, id: { gt: last } }, where] },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    })
    if (batch.length === 0) break
    last = batch[batch.length - 1].id
    moves.push(...(await place(db, { congregationId, kinds, entranceIds: batch.map(entrance => entrance.id) })))
  }
  await auditMoves(db, moves, { congregationId, actorId })
}

/**
 * The telephone type was turned on or off. While it is on, door-to-door zones leave out the entrances with a door code
 * that are not open early. Telephone zones take the same entrances either way.
 */
export function followPhoneTypeSwitch(db: TransactionClient, who: ZoneFollower): Promise<void> {
  return followZonesEverywhere(db, { ...who, where: { access: TerritoryAccess.Code } })
}

async function place(
  db: TransactionClient,
  { congregationId, kinds, entranceIds }: { congregationId: number; kinds: TerritoryKindKey[]; entranceIds: number[] },
): Promise<EntranceMove[]> {
  const phoneTypeActive =
    (await getBoolSetting(db, TerritorySettingKey.TerritoryTypePhoneActive, congregationId)) ?? false
  const moves: EntranceMove[] = []
  for (const type of kinds) {
    moves.push(...(await placeEntrancesInZones(db, { congregationId, type, entranceIds }, { phoneTypeActive })))
  }
  return moves
}

/**
 * One entry per territory: the entrances that came in and those that left. One with no zone gets it too, when another's
 * zone takes its entrance. Saved with the moves or not at all: nothing else tells that they happened.
 */
async function auditMoves(db: TransactionClient, moves: EntranceMove[], { congregationId, actorId }: ZoneFollower) {
  const changes = new Map<number, { entered: number[]; left: number[] }>()
  const changesOf = (territoryId: number) => {
    const known = changes.get(territoryId) ?? { entered: [], left: [] }
    changes.set(territoryId, known)
    return known
  }
  for (const { entranceId, from, to } of moves) {
    for (const territoryId of from) changesOf(territoryId).left.push(entranceId)
    if (to != null) changesOf(to).entered.push(entranceId)
  }

  for (const [territoryId, metadata] of changes) {
    await auditInTransaction(db, {
      action: AuditAction.TerritoryZoneEntrancesChanged,
      congregationId,
      actorId,
      entityType: 'Territory',
      entityId: territoryId,
      metadata,
    })
  }
}
