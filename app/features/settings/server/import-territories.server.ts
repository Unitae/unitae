import type JsZip from 'jszip'
import { Prisma } from '~/database/generated/client'
import type { TerritoryAttributionKind } from '~/features/territories'
import { type KindModes, planZoneRestore, TerritoryKindKey } from '~/features/territories/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { instantOf } from './import-schedules.server'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-territories')

export async function importTerritories(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readTerritories(zip)
  const { zones, leftOut } = await planZoneRestore(db, congregationId, records)
  if (leftOut.length > 0) logger.warn('Zones left out of the import', { congregationId, territories: leftOut })

  for (const record of records) {
    const existing = await db.territory.findFirst({ where: { number: record.number, congregationId } })
    const zone = zones.get(record.number) ?? Prisma.DbNull
    const data = { type: record.type as TerritoryKindKey, notes: record.notes, zone }
    if (existing) {
      if (existing.zone != null && zone === Prisma.DbNull) {
        logger.warn('Zone dropped: the archive changes the type of its territory, or gives its ground to another', {
          congregationId,
          territoryId: existing.id,
          from: existing.type,
          to: record.type,
        })
      }
      await db.territory.update({ where: { id_congregationId: { id: existing.id, congregationId } }, data })
      idMap.set('territories', record.id, existing.id)
    } else {
      const created = await db.territory.create({ data: { number: record.number, ...data, congregationId } })
      idMap.set('territories', record.id, created.id)
    }
  }
}

function readTerritories(zip: JsZip) {
  // `zone`: from archive 2.51 on.
  return readNdjsonFile<{ id: number; number: string; type: string; notes: string; zone?: unknown }>(zip, 'territories')
}

/** The territories whose zone the import will leave out or erase, by number, to say so before it starts. */
export async function listZonesLost(zip: JsZip, db: TransactionClient, congregationId: number) {
  const { leftOut, erased } = await planZoneRestore(db, congregationId, await readTerritories(zip))
  return { leftOut, erased }
}

/** How the archive's territory types are made (from archive 2.51 on); a type it says nothing of stays as it is. */
export async function readArchivedModes(zip: JsZip): Promise<KindModes> {
  const records = await readNdjsonFile<{ key: string; mode?: unknown }>(zip, 'territory-kinds')
  return Object.fromEntries(
    records.flatMap(({ key, mode }) => {
      const known = Object.values(TerritoryKindKey).some(kind => kind === key)
      return known && (mode === 'Zone' || mode === 'Entrance') ? [[key, mode]] : []
    }),
  )
}

/**
 * Kinds are seeded per congregation before an import runs, so the archive's rows
 * are matched by key rather than created — only a kind the target congregation
 * does not have yet (a future custom kind) is inserted. Their modes are written apart (`readArchivedModes`).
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
  pausedAt?: unknown
  pausedByCampaignId?: number | null
}

/**
 * The loan's pause. A campaign left out will never resume the loans it had paused: an open one resumes here, its due
 * date moved by the time it was paused.
 */
function restoredPause(loan: ArchivedLoan, idMap: EntityIdMap, now: Date) {
  const lateDate = new Date(loan.lateDate)
  const pausedAt = instantOf(loan.pausedAt)
  if (pausedAt == null) return { pausedAt: null, pausedByCampaignId: null, lateDate, resumed: false }

  const pausedByCampaignId = idMap.getOptional('campaigns', loan.pausedByCampaignId)
  if (pausedByCampaignId != null || loan.endDate != null) {
    return { pausedAt, pausedByCampaignId, lateDate, resumed: false }
  }
  lateDate.setTime(lateDate.getTime() + Math.max(0, now.getTime() - pausedAt.getTime()))
  return { pausedAt: null, pausedByCampaignId: null, lateDate, resumed: true }
}

/** Restores the loans, after the campaigns they name (2.48). A campaign left out leaves its loans regular. */
export async function importAttributions(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const now = new Date()
  const loanIds = {
    leftOut: [] as number[],
    unlinked: [] as number[],
    resumed: [] as number[],
    unreadPause: [] as number[],
  }
  for (const record of await readNdjsonFile<ArchivedLoan>(zip, 'attributions')) {
    const publisherId = idMap.getOptional('members', record.publisherId)
    const territoryId = idMap.getOptional('territories', record.territoryId)
    if (!publisherId || !territoryId) {
      loanIds.leftOut.push(record.id)
      continue
    }

    const { resumed, ...pause } = restoredPause(record, idMap, now)
    const campaignId = idMap.getOptional('campaigns', record.campaignId)
    if (resumed) loanIds.resumed.push(record.id)
    if (record.pausedAt != null && instantOf(record.pausedAt) == null) loanIds.unreadPause.push(record.id)
    if (record.campaignId != null && campaignId == null) loanIds.unlinked.push(record.id)

    const created = await db.attribution.create({
      data: {
        type: record.type as TerritoryAttributionKind,
        publisherId,
        territoryId,
        startDate: new Date(record.startDate),
        endDate: record.endDate ? new Date(record.endDate) : null,
        notes: record.notes,
        campaignId,
        ...pause,
        congregationId,
      },
    })
    idMap.set('attributions', record.id, created.id)
  }
  if (Object.values(loanIds).some(ids => ids.length > 0)) {
    logger.warn(
      'Left out loans whose publisher or territory did not come back, or restored some without their campaign or pause',
      { congregationId, loanIds },
    )
  }
}
