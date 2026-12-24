import type JsZip from 'jszip'
import type { TerritoryAttributionKind, TerritoryKindKey } from '~/features/territories'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { CAMPAIGNS_ALREADY_OVER } from './import-campaigns.server'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-territories')

export async function importTerritories(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ id: number; number: string; type: string; notes: string }>(zip, 'territories')
  for (const record of records) {
    const existing = await db.territory.findFirst({ where: { number: record.number, congregationId } })
    if (existing) {
      await db.territory.update({
        where: { id_congregationId: { id: existing.id, congregationId } },
        data: { type: record.type as TerritoryKindKey, notes: record.notes },
      })
      idMap.set('territories', record.id, existing.id)
    } else {
      const created = await db.territory.create({
        data: { number: record.number, type: record.type as TerritoryKindKey, notes: record.notes, congregationId },
      })
      idMap.set('territories', record.id, created.id)
    }
  }
}

/**
 * Kinds are seeded per congregation before an import runs, so the archive's rows
 * are matched by key rather than created — only a kind the target congregation
 * does not have yet (a future custom kind) is inserted.
 */
export async function importTerritoryKinds(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ id: number; key: string; name: string | null; isBuiltIn: boolean }>(
    zip,
    'territory-kinds',
  )
  for (const record of records) {
    const existing = await db.territoryKind.findFirst({ where: { key: record.key, congregationId } })
    if (existing) {
      idMap.set('territory-kinds', record.id, existing.id)
      continue
    }
    const created = await db.territoryKind.create({
      data: { key: record.key, name: record.name, isBuiltIn: record.isBuiltIn, congregationId },
    })
    idMap.set('territory-kinds', record.id, created.id)
  }
}

export async function importTerritoryKindAllowedRoles(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ kindId: number; roleId: number }>(zip, 'territory-kind-allowed-roles')
  const data: { kindId: number; roleId: number; congregationId: number }[] = []

  for (const record of records) {
    const kindId = idMap.getOptional('territory-kinds', record.kindId)
    const roleId = idMap.getOptional('roles', record.roleId)
    if (!kindId || !roleId) continue
    data.push({ kindId, roleId, congregationId })
  }

  if (data.length > 0) {
    await db.territoryKindAllowedRole.createMany({ data, skipDuplicates: true })
  }
}

export async function importTerritoryCardOverlays(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{
    id: number
    name: string | null
    color: string
    paths: unknown
  }>(zip, 'territory-card-overlays')

  for (const record of records) {
    const created = await db.territoryCardOverlay.create({
      data: {
        name: record.name,
        color: record.color,
        paths: record.paths as never,
        congregationId,
      },
    })
    idMap.set('territory-card-overlays', record.id, created.id)
  }
}

export async function importTerritoryPerimeter(
  zip: JsZip,
  db: TransactionClient,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ paths: unknown }>(zip, 'territory-perimeter')
  const record = records[0]
  if (!record) return

  await db.territoryPerimeter.upsert({
    where: { congregationId },
    update: { paths: record.paths as never },
    create: { paths: record.paths as never, congregationId },
  })
}

interface ArchivedLoan {
  id: number
  type: string
  publisherId: number
  territoryId: number
  startDate: string
  endDate: string | null
  lateDate: string
  notes: string
  /** The three below: from archive 2.48 on. */
  campaignId?: number | null
  pausedAt?: string | null
  pausedByCampaignId?: number | null
}

/**
 * What a restore changes on the loans of a campaign left out, or that the congregation already ended: no end of it will
 * run on them. Whatever its end options were:
 * - an open loan it had paused resumes, its due date moved by the time it was paused;
 * - an open loan made for it on the same territory is returned, or the territory would be out twice. On any other
 *   territory it stays out.
 */
function campaignSettlement(loans: ArchivedLoan[], idMap: EntityIdMap) {
  const isOver = (campaignId: number | null | undefined) =>
    campaignId != null &&
    (idMap.getOptional('campaigns', campaignId) == null ||
      idMap.getOptional(CAMPAIGNS_ALREADY_OVER, campaignId) != null)
  const open = loans.filter(loan => loan.endDate == null)
  const resumed = open.filter(loan => loan.pausedAt != null && isOver(loan.pausedByCampaignId))
  const territories = new Set(resumed.map(loan => loan.territoryId))
  const returned = open.filter(loan => isOver(loan.campaignId) && territories.has(loan.territoryId))
  return { resumed: new Set(resumed.map(loan => loan.id)), returned: new Set(returned.map(loan => loan.id)) }
}

/** The loan's due date, moved by the time it was paused: what a campaign's end does when it resumes it. */
function resumedLateDate(loan: ArchivedLoan, now: Date): Date {
  const pausedFor = loan.pausedAt == null ? 0 : now.getTime() - new Date(loan.pausedAt).getTime()
  return new Date(new Date(loan.lateDate).getTime() + Math.max(0, pausedFor))
}

const dateOrNull = (value: string | null | undefined) => (value ? new Date(value) : null)

/** Restores the loans, after the campaigns they name (2.48); see campaignSettlement for those of a campaign now over. */
export async function importAttributions(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<ArchivedLoan>(zip, 'attributions')
  const now = new Date()
  const { resumed, returned } = campaignSettlement(records, idMap)

  for (const record of records) {
    const publisherId = idMap.getOptional('members', record.publisherId)
    const territoryId = idMap.getOptional('territories', record.territoryId)
    if (!publisherId || !territoryId) continue

    const resumes = resumed.has(record.id)
    const created = await db.attribution.create({
      data: {
        type: record.type as TerritoryAttributionKind,
        publisherId,
        territoryId,
        startDate: new Date(record.startDate),
        endDate: returned.has(record.id) ? now : dateOrNull(record.endDate),
        lateDate: resumes ? resumedLateDate(record, now) : new Date(record.lateDate),
        notes: record.notes,
        campaignId: idMap.getOptional('campaigns', record.campaignId),
        pausedAt: resumes ? null : dateOrNull(record.pausedAt),
        pausedByCampaignId: resumes ? null : idMap.getOptional('campaigns', record.pausedByCampaignId),
        congregationId,
      },
    })
    idMap.set('attributions', record.id, created.id)
  }

  const unlinked = records.filter(
    loan => loan.campaignId != null && idMap.getOptional('campaigns', loan.campaignId) == null,
  )
  if (resumed.size + returned.size + unlinked.length > 0) {
    logger.warn('Restored loans of campaigns left out or already over: resumed, returned or without their campaign', {
      congregationId,
      loanIds: { resumed: [...resumed], returned: [...returned], unlinked: unlinked.map(loan => loan.id) },
    })
  }
}
