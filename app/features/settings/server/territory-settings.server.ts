import { AuditAction, audit } from '~/shared/domain/audit.server'
import { clearSetting, setSetting } from '~/shared/domain/settings.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'

export interface TerritorySettingsUpdate {
  zips: string[]
  /** The BANO file of the department; empty stops the address synchronisation. */
  banoUrl: string
  /** In months. */
  prospectionValidity: number
  mapTabActive: boolean
  zoneListActive: boolean
  zoneCardListActive: boolean
  pmrActive: boolean
}

/** Saves the territory settings page, then leaves one line in the audit log. */
export async function updateTerritorySettings(
  db: TransactionClient,
  congregationId: number,
  actorId: number,
  input: TerritorySettingsUpdate,
) {
  const set = (key: TerritorySettingKey, value: string) => setSetting(db, key, value, congregationId)
  const zips = input.zips.filter(zip => zip !== '')

  await set(TerritorySettingKey.TerritoryZipCodes, JSON.stringify(zips))
  if (input.banoUrl === '') await clearSetting(db, TerritorySettingKey.BanoUrl, congregationId)
  else await set(TerritorySettingKey.BanoUrl, input.banoUrl)
  await set(TerritorySettingKey.ProspectionValidity, String(input.prospectionValidity))
  await set(TerritorySettingKey.MapTabActive, String(input.mapTabActive))
  await set(TerritorySettingKey.ZoneListActive, String(input.zoneListActive))
  await set(TerritorySettingKey.ZoneCardListActive, String(input.zoneCardListActive))
  await set(TerritorySettingKey.PmrActive, String(input.pmrActive))

  audit({
    action: AuditAction.TerritorySettingsUpdated,
    congregationId,
    actorId,
    metadata: {
      banoUrl: input.banoUrl || null,
      zips,
      prospectionValidity: input.prospectionValidity,
      mapTabActive: input.mapTabActive,
      zoneListActive: input.zoneListActive,
      zoneCardListActive: input.zoneCardListActive,
      pmrActive: input.pmrActive,
    },
  })
}
