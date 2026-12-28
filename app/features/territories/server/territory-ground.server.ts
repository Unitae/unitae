import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { getBoolSetting } from '~/shared/domain/settings.server'
import { ConflictError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { setTerritoryEntrances, type TerritoryEntrancesInput } from './territory-entrances.server'
import { saveTerritoryZone, type ZoneSummary } from './territory-zone.server'
import { lockKindsMadeByZone } from './zone-membership.server'

/** What the editor sends for a territory: its entrances, or its zone, `null` when that did not change. */
export type TerritoryGround =
  | (TerritoryEntrancesInput & { zone?: never })
  | { zone: ZonePoint[] | null; entranceIds?: never; reassignments?: never }

/**
 * Refuses a list of entrances for a type made by zone, and a zone for a type made by entrance: the type changed since
 * the page was opened. Call it before the first write: it holds the mode, and takes the zones when there are any.
 */
export async function lockGroundMode(
  db: TransactionClient,
  target: { congregationId: number; type: TerritoryKindKey },
  ground: TerritoryGround,
): Promise<void> {
  const byZone = (await lockKindsMadeByZone(db, target.congregationId)).includes(target.type)
  if (byZone && !('zone' in ground)) throw new ConflictError('territory_kind_by_zone')
  if (!byZone && 'zone' in ground) throw new ConflictError('territory_kind_not_by_zone')
}

/** A territory made by zone starts with one: without it, nothing could ever enter. */
export function assertGroundGiven(ground: TerritoryGround): void {
  if ('zone' in ground && ground.zone == null) throw new ValidationError('zone', 'zone-missing')
}

/** Gives a territory its entrances or its zone. Returns what the zone did, for the caller's audit entry. */
export async function setTerritoryGround(
  db: TransactionClient,
  target: { id: number; type: TerritoryKindKey; congregationId: number; actorId: number },
  ground: TerritoryGround,
): Promise<ZoneSummary | null> {
  const { id, congregationId, actorId } = target
  if (!('zone' in ground)) {
    await setTerritoryEntrances(db, target, ground, congregationId, actorId)
    return null
  }
  if (ground.zone == null) return null
  const phoneTypeActive =
    (await getBoolSetting(db, TerritorySettingKey.TerritoryTypePhoneActive, congregationId)) ?? false
  const { summary } = await saveTerritoryZone(
    db,
    { territoryId: id, zone: ground.zone, congregationId },
    { phoneTypeActive },
  )
  return summary
}
