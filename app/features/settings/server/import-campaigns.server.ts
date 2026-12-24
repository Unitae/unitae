import type JsZip from 'jszip'
import { CampaignRegularEndAction, CampaignRegularStartAction } from '~/features/territories/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { instantOf } from './import-schedules.server'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-campaigns')

interface CampaignRecord {
  id: number
  name: string
  notes: string
  startDate: string
  endDate: string
  restPeriodDays: number | null
  startRegularAction: string
  startAutoReassign: boolean
  endCloseCampaign: boolean
  endRegularAction: string
  activatedAt: string | null
  endedAt: string | null
}

/** The row's own values, or null when the database or the app could not hold them. */
function campaignData(record: CampaignRecord) {
  const startDate = instantOf(record.startDate)
  const endDate = instantOf(record.endDate)
  const activatedAt = record.activatedAt == null ? null : instantOf(record.activatedAt)
  const endedAt = record.endedAt == null ? null : instantOf(record.endedAt)
  if (startDate == null || endDate == null || endDate < startDate) return null
  // An unread stamp is not an absent one: without it, a campaign that ran would start again.
  if ((record.activatedAt != null && activatedAt == null) || (record.endedAt != null && endedAt == null)) return null

  const startRegularAction = Object.values(CampaignRegularStartAction).find(each => each === record.startRegularAction)
  const endRegularAction = Object.values(CampaignRegularEndAction).find(each => each === record.endRegularAction)
  if (startRegularAction == null || endRegularAction == null) return null

  return {
    name: record.name,
    notes: record.notes,
    startDate,
    endDate,
    restPeriodDays: record.restPeriodDays,
    startRegularAction,
    startAutoReassign: record.startAutoReassign,
    endCloseCampaign: record.endCloseCampaign,
    endRegularAction,
    activatedAt,
    endedAt,
  }
}

type CampaignData = NonNullable<ReturnType<typeof campaignData>>

/** Whether the congregation has another campaign, not ended, that this one could not run beside. */
async function hasRival(
  db: TransactionClient,
  congregationId: number,
  data: CampaignData,
  existingId: number | undefined,
): Promise<boolean> {
  if (data.endedAt != null) return false
  const rival = await db.campaign.findFirst({
    where: {
      congregationId,
      endedAt: null,
      id: { not: existingId },
      OR: [
        { startDate: { lte: data.endDate }, endDate: { gte: data.startDate } },
        ...(data.activatedAt != null ? [{ activatedAt: { not: null } }] : []),
      ],
    },
    select: { id: true },
  })
  return rival != null
}

/** Writes the campaign and replaces its territories; returns its id. */
async function saveCampaign(
  db: TransactionClient,
  congregationId: number,
  data: CampaignData,
  existingId: number | undefined,
  territoryIds: number[],
): Promise<number> {
  const { id } =
    existingId == null
      ? await db.campaign.create({ data: { ...data, congregationId }, select: { id: true } })
      : await db.campaign.update({
          where: { id_congregationId: { id: existingId, congregationId } },
          data,
          select: { id: true },
        })
  await db.campaignTerritory.deleteMany({ where: { campaignId: id, congregationId } })
  await db.campaignTerritory.createMany({
    data: territoryIds.map(territoryId => ({ campaignId: id, territoryId, congregationId })),
    skipDuplicates: true,
  })
  return id
}

/**
 * Restores the publishing campaigns and the territories each one covers (2.48), before the loans that name them. A
 * campaign the congregation already has (same name and dates) is updated. Left out, each named in one log line:
 * - one whose row does not read;
 * - one that covers chosen territories, none of which came back: an empty scope means every territory;
 * - one not ended, when another campaign not ended runs on the same days or is running too: only one may run at a time.
 * The loans of a campaign left out are then restored as regular work (importAttributions).
 */
export async function importCampaigns(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<CampaignRecord>(zip, 'campaigns')
  const scopes = await readNdjsonFile<{ campaignId: number; territoryId: number }>(zip, 'campaign-territories')

  for (const record of records) {
    const leaveOut = (reason: string) =>
      logger.warn('Left out a campaign', { congregationId, campaign: record.id, reason })

    const data = campaignData(record)
    if (data == null) {
      leaveOut('its row does not read')
      continue
    }

    const scope = scopes.filter(row => row.campaignId === record.id)
    const territoryIds = scope.flatMap(row => idMap.getOptional('territories', row.territoryId) ?? [])
    if (scope.length > 0 && territoryIds.length === 0) {
      leaveOut('none of its territories came back')
      continue
    }

    const existing = await db.campaign.findFirst({
      where: { congregationId, name: data.name, startDate: data.startDate, endDate: data.endDate },
      orderBy: { id: 'asc' },
      select: { id: true },
    })
    if (await hasRival(db, congregationId, data, existing?.id)) {
      leaveOut('another campaign, not ended, runs then')
      continue
    }

    idMap.set('campaigns', record.id, await saveCampaign(db, congregationId, data, existing?.id, territoryIds))
  }
}
