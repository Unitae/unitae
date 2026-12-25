import type JsZip from 'jszip'
import { z } from 'zod'
import type { Campaign } from '~/database/generated/client'
import { CampaignRegularEndAction, CampaignRegularStartAction } from '~/features/territories/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { ArchiveRefusedError, hasNdjsonFile, readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-campaigns')

const instant = z.iso.datetime().transform(value => new Date(value))

// Every value is checked: one the database refused would undo the whole restore, and a stamp read as absent would make
// a campaign start or end again.
const campaignSchema = z
  .object({
    id: z.int(),
    name: z.string(),
    notes: z.string(),
    startDate: instant,
    endDate: instant,
    restPeriodDays: z.int32().min(0).nullable(),
    startRegularAction: z.enum(CampaignRegularStartAction),
    startAutoReassign: z.boolean(),
    endCloseCampaign: z.boolean(),
    endRegularAction: z.enum(CampaignRegularEndAction),
    activatedAt: instant.nullable(),
    endedAt: instant.nullable(),
  })
  .refine(campaign => campaign.startDate <= campaign.endDate, { path: ['endDate'], message: 'before startDate' })

type CampaignData = Omit<z.infer<typeof campaignSchema>, 'id'>

function readCampaign(record: unknown): { data: CampaignData | null; fault: string } {
  const parsed = campaignSchema.safeParse(record)
  if (parsed.success) {
    const { id: _, ...data } = parsed.data
    return { data, fault: '' }
  }
  const issue = parsed.error.issues[0]
  return { data: null, fault: `${issue.path.join('.')}, ${issue.message}` }
}

/** A campaign ended in the congregation whose restored loans its end has yet to settle (settleEndedCampaignLoans). */
type EndedCampaign = Pick<Campaign, 'id' | 'endCloseCampaign' | 'endRegularAction'>

const ENDED_CAMPAIGN = { id: true, endCloseCampaign: true, endRegularAction: true } as const

/** The campaign the congregation already has under this name and these dates. */
function findExisting(db: TransactionClient, congregationId: number, data: CampaignData) {
  return db.campaign.findFirst({
    where: { congregationId, name: data.name, startDate: data.startDate, endDate: data.endDate },
    orderBy: { id: 'asc' },
    select: { ...ENDED_CAMPAIGN, endedAt: true },
  })
}

/**
 * Why the campaign cannot go on in this congregation; null when it can, or has ended. Only one may run at a time: none
 * on the same days, nor two started.
 */
async function reasonToStop(db: TransactionClient, congregationId: number, data: CampaignData): Promise<string | null> {
  if (data.endedAt != null) return null
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  // The next sweep would start it and end it at once, on today's loans.
  if (data.activatedAt == null && data.endDate < today) return 'it never started and its dates are past'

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

/** The territories each campaign covers, by archived ids. Grouped once, not searched per campaign: there may be many of both. */
async function readScopes(zip: JsZip): Promise<Map<number, number[]>> {
  const scopes = new Map<number, number[]>()
  for (const row of await readNdjsonFile<{ campaignId: number; territoryId: number }>(zip, 'campaign-territories')) {
    const scope = scopes.get(row.campaignId)
    if (scope == null) scopes.set(row.campaignId, [row.territoryId])
    else scope.push(row.territoryId)
  }
  return scopes
}

/** Adds the campaign and its territories. */
async function createCampaign(
  db: TransactionClient,
  congregationId: number,
  data: CampaignData,
  territoryIds: number[],
): Promise<EndedCampaign> {
  const campaign = await db.campaign.create({ data: { ...data, congregationId }, select: ENDED_CAMPAIGN })
  await db.campaignTerritory.createMany({
    data: territoryIds.map(territoryId => ({ campaignId: campaign.id, territoryId, congregationId })),
    skipDuplicates: true,
  })
  return campaign
}

/**
 * Restores the publishing campaigns and the territories each one covers (2.48), before the loans that name them.
 *
 * A campaign the congregation already has (same name and dates) stays as it is: its loans follow its state, which only
 * its own start and end may change. The archive's loans join it.
 *
 * One that cannot go on here (reasonToStop) is restored as ended if it had started, or its loans would lose it; if it
 * had not, it has no loans and is left out. Also left out: one whose row does not read, and one that covers chosen
 * territories, none of which came back, since an empty scope means every territory.
 *
 * Returns the campaigns whose end must settle the restored loans, once importAttributions has run.
 */
export async function importCampaigns(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<EndedCampaign[]> {
  const records = await readNdjsonFile<{ id: number }>(zip, 'campaigns')
  if (records.length > 0 && !hasNdjsonFile(zip, 'campaign-territories')) {
    throw new ArchiveRefusedError('campaigns without the file of their territories')
  }
  const scopes = await readScopes(zip)

  const toSettle: EndedCampaign[] = []
  for (const record of records) {
    const log = (message: string, details: object) =>
      logger.warn(message, { congregationId, campaignId: record.id, ...details })

    const { data, fault } = readCampaign(record)
    if (data == null) {
      log('Left out a campaign', { reason: `its row does not read: ${fault}` })
      continue
    }

    const existing = await findExisting(db, congregationId, data)
    if (existing != null) {
      idMap.set('campaigns', record.id, existing.id)
      if (existing.endedAt != null && data.endedAt == null) {
        toSettle.push(existing)
        log(
          'Kept a campaign that has ended here: its end options settle the loans of the archive, which has it running',
          {
            existingId: existing.id,
          },
        )
      }
      continue
    }

    const scope = scopes.get(record.id) ?? []
    const territoryIds = scope.flatMap(id => idMap.getOptional('territories', id) ?? [])
    const missing = scope.length - territoryIds.length
    const scopeLost = missing > 0 && territoryIds.length === 0
    const reason = scopeLost ? 'none of its territories came back' : await reasonToStop(db, congregationId, data)
    if (scopeLost || (reason != null && data.activatedAt == null)) {
      log('Left out a campaign', { reason })
      continue
    }

    const endedAt = reason == null ? data.endedAt : new Date()
    const campaign = await createCampaign(db, congregationId, { ...data, endedAt }, territoryIds)
    idMap.set('campaigns', record.id, campaign.id)
    if (reason != null) toSettle.push(campaign)
    if (reason != null || missing > 0) {
      log('Restored a campaign as ended, or without some of its territories', { endedBecause: reason, missing })
    }
  }
  return toSettle
}
