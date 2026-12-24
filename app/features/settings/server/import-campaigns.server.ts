import type JsZip from 'jszip'
import { z } from 'zod'
import { CampaignRegularEndAction, CampaignRegularStartAction } from '~/features/territories/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { hasNdjsonFile, readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-campaigns')

/**
 * The id map's entry for a campaign the archive has not ended and the congregation already ended: its end will not run
 * again, so importAttributions settles the archive's loans itself.
 */
export const CAMPAIGNS_ALREADY_OVER = 'campaigns-already-over'

const instant = z.iso.datetime().transform(value => new Date(value))

// Every value is checked: one the database refused would undo the whole restore, and a stamp read as absent would make
// a campaign start or end again.
const campaignSchema = z
  .object({
    name: z.string(),
    notes: z.string(),
    startDate: instant,
    endDate: instant,
    restPeriodDays: z.int().nullable(),
    startRegularAction: z.enum(CampaignRegularStartAction),
    startAutoReassign: z.boolean(),
    endCloseCampaign: z.boolean(),
    endRegularAction: z.enum(CampaignRegularEndAction),
    activatedAt: instant.nullable(),
    endedAt: instant.nullable(),
  })
  .refine(campaign => campaign.startDate <= campaign.endDate, { path: ['endDate'], message: 'before startDate' })

type CampaignData = z.infer<typeof campaignSchema>

/** Never started, and its last day is past: the next sweep would start it and end it at once, on today's loans. */
function missedItsDates(data: CampaignData): boolean {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return data.activatedAt == null && data.endedAt == null && data.endDate < today
}

/** Why a campaign the congregation does not have yet cannot be added; null when it can. */
async function reasonToLeaveOut(
  db: TransactionClient,
  congregationId: number,
  data: CampaignData,
  scope: { chosen: number; restored: number },
): Promise<string | null> {
  if (missedItsDates(data)) return 'it never started and its dates are past'
  // An empty scope means every territory.
  if (scope.chosen > 0 && scope.restored === 0) return 'none of its territories came back'
  if (data.endedAt != null) return null

  // Only one campaign may run at a time: none on the same days, nor two started.
  const rival = await db.campaign.findFirst({
    where: {
      congregationId,
      endedAt: null,
      OR: [
        { startDate: { lte: data.endDate }, endDate: { gte: data.startDate } },
        ...(data.activatedAt != null ? [{ activatedAt: { not: null } }] : []),
      ],
    },
    select: { id: true },
  })
  return rival == null ? null : `campaign ${rival.id}, not ended, is on the same days or has started too`
}

/** The campaign the congregation already has under this name and these dates. */
function findExisting(db: TransactionClient, congregationId: number, data: CampaignData) {
  return db.campaign.findFirst({
    where: { congregationId, name: data.name, startDate: data.startDate, endDate: data.endDate },
    orderBy: { id: 'asc' },
    select: { id: true, endedAt: true },
  })
}

/**
 * Restores the publishing campaigns and the territories each one covers (2.48), before the loans that name them.
 *
 * A campaign the congregation already has (same name and dates) stays as it is: its loans follow its state, which only
 * its own start and end may change. The archive's loans join it.
 *
 * Left out, each named in one log line:
 * - one whose row does not read;
 * - one that never started and whose dates are past;
 * - one that covers chosen territories, none of which came back;
 * - one not ended, when the congregation has another it could not run beside.
 * An archive without the file of their territories is refused: which campaigns cover them all cannot be told.
 * importAttributions says what becomes of their loans.
 */
export async function importCampaigns(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ id: number }>(zip, 'campaigns')
  if (records.length > 0 && !hasNdjsonFile(zip, 'campaign-territories')) {
    throw new Error('Invalid archive: campaigns without the file of their territories')
  }
  const scopes = await readNdjsonFile<{ campaignId: number; territoryId: number }>(zip, 'campaign-territories')

  for (const record of records) {
    const log = (message: string, details: object) =>
      logger.warn(message, { congregationId, campaignId: record.id, ...details })

    const parsed = campaignSchema.safeParse(record)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      log('Left out a campaign', { reason: `its row does not read: ${issue.path.join('.')}, ${issue.message}` })
      continue
    }
    const data = parsed.data

    const existing = await findExisting(db, congregationId, data)
    if (existing != null) {
      idMap.set('campaigns', record.id, existing.id)
      if (existing.endedAt != null && data.endedAt == null) idMap.set(CAMPAIGNS_ALREADY_OVER, record.id, existing.id)
      continue
    }

    const scope = scopes.filter(row => row.campaignId === record.id)
    const territoryIds = scope.flatMap(row => idMap.getOptional('territories', row.territoryId) ?? [])
    const reason = await reasonToLeaveOut(db, congregationId, data, {
      chosen: scope.length,
      restored: territoryIds.length,
    })
    if (reason != null) {
      log('Left out a campaign', { reason })
      continue
    }

    const { id } = await db.campaign.create({ data: { ...data, congregationId }, select: { id: true } })
    await db.campaignTerritory.createMany({
      data: territoryIds.map(territoryId => ({ campaignId: id, territoryId, congregationId })),
      skipDuplicates: true,
    })
    idMap.set('campaigns', record.id, id)
    const missing = scope.length - territoryIds.length
    if (missing > 0) log('Restored a campaign without some of its territories, which did not come back', { missing })
  }
}
