import type { Prisma } from '~/database/generated/client'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { getBoolSetting } from '~/shared/domain/settings.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { entranceKindForTerritoryType } from './buildings.server'
import { type EntranceMove, lockZones, placeEntrancesInZones } from './zone-membership.server'

interface ZoneFollower {
  congregationId: number
  actorId: number
}

/**
 * Runs a change to buildings or entrances, then puts the entrances it concerns where the zones say they belong. Every
 * service that changes a position, a survey, the way in, or whether a building is active goes through this.
 *
 * `concerned` picks those entrances. It is read before the change and again after it, so one that is created, split off
 * or left behind is followed too. Costs a lock and one query where no kind is made by zone.
 */
export async function followZones<T>(
  db: TransactionClient,
  { congregationId, actorId, concerned }: ZoneFollower & { concerned: Prisma.BuildingEntranceWhereInput },
  change: () => Promise<T>,
): Promise<T> {
  // Before the change: one that deletes an entrance would otherwise wait for a zone being saved, which waits for it.
  await lockZones(db, congregationId)
  const kinds = await kindsMadeByZone(db, congregationId)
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
  await place(db, { congregationId, actorId, kinds, entranceIds: [...before, ...(await read())] })
  return result
}

/**
 * Puts every entrance of a congregation where the zones say it belongs, or those `where` picks: a setting changed what
 * the zones take, or an archive was imported. In batches, as one statement over thousands of entrances takes minutes.
 */
export async function followZonesEverywhere(
  db: TransactionClient,
  {
    congregationId,
    actorId,
    where = {},
    batchSize = 1000,
  }: ZoneFollower & { where?: Prisma.BuildingEntranceWhereInput; batchSize?: number },
): Promise<void> {
  await lockZones(db, congregationId)
  const kinds = await kindsMadeByZone(db, congregationId)
  if (kinds.length === 0) return

  const entranceKinds = [...new Set(kinds.map(kind => entranceKindForTerritoryType[kind]))]
  let last = 0
  while (true) {
    const batch = await db.buildingEntrance.findMany({
      where: { AND: [{ congregationId, kind: { in: entranceKinds }, id: { gt: last } }, where] },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    })
    if (batch.length === 0) return
    last = batch[batch.length - 1].id
    await place(db, { congregationId, actorId, kinds, entranceIds: batch.map(entrance => entrance.id) })
  }
}

/** The telephone type was turned on or off: entrances with a door code change hands with the door-to-door zones. */
export function followPhoneTypeSwitch(db: TransactionClient, who: ZoneFollower): Promise<void> {
  return followZonesEverywhere(db, { ...who, where: { access: TerritoryAccess.Code } })
}

async function kindsMadeByZone(db: TransactionClient, congregationId: number): Promise<TerritoryKindKey[]> {
  const rows = await db.territoryKind.findMany({ where: { congregationId, mode: 'Zone' }, select: { key: true } })
  const keys = new Set(rows.map(row => row.key))
  return Object.values(TerritoryKindKey).filter(kind => keys.has(kind))
}

async function place(
  db: TransactionClient,
  { congregationId, actorId, kinds, entranceIds }: ZoneFollower & { kinds: TerritoryKindKey[]; entranceIds: number[] },
) {
  const phoneTypeActive =
    (await getBoolSetting(db, TerritorySettingKey.TerritoryTypePhoneActive, congregationId)) ?? false
  for (const type of kinds) {
    const moves = await placeEntrancesInZones(db, { congregationId, type, entranceIds }, { phoneTypeActive })
    auditMoves(moves, { congregationId, actorId })
  }
}

/** One entry per territory, so that each one's history tells what its zone brought in or let go. */
function auditMoves(moves: EntranceMove[], { congregationId, actorId }: ZoneFollower) {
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
    audit({
      action: AuditAction.TerritoryZoneEntrancesChanged,
      congregationId,
      actorId,
      entityType: 'Territory',
      entityId: territoryId,
      metadata,
    })
  }
}
