import type JsZip from 'jszip'
import type { EntranceKind } from '~/features/territories'
import { computeEntranceCentroid } from '~/features/territories/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { stripDiacritics } from '~/shared/utils/strip-diacritics'
import type { EntityIdMap } from './data-transfer.type'
import { type ImportedKinds, surveyedKeyOf } from './import-territory-kinds.server'
import { readNdjsonFile } from './ndjson-archive'

export async function importBuildings(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{
    id: number
    number: string
    street: string
    zip: string
    latitude: number | null
    longitude: number | null
    active: boolean
    inTerritory: boolean
    inOpenData: boolean
    // Absent from archives exported before sync runs were recorded.
    lastSeenInSourceAt?: string | null
    prospectionDate: string | null
    notes: string
    importantNotes: string
  }>(zip, 'buildings')
  const importedAt = new Date()

  for (const record of records) {
    const existing = await db.building.findFirst({
      where: { number: record.number, street: record.street, zip: record.zip, congregationId },
    })

    const data = {
      // Refresh `streetNormalized` on both create and update so legacy rows
      // that pre-date the normalized column get backfilled when re-imported.
      streetNormalized: stripDiacritics(record.street),
      latitude: record.latitude,
      longitude: record.longitude,
      active: record.active,
      inTerritory: record.inTerritory,
      inOpenData: record.inOpenData,
      lastSeenInSourceAt: lastSeenInSource(record, importedAt),
      prospectionDate: record.prospectionDate ? new Date(record.prospectionDate) : null,
      notes: record.notes,
      importantNotes: record.importantNotes,
    }

    if (existing) {
      await db.building.update({ where: { id_congregationId: { id: existing.id, congregationId } }, data })
      idMap.set('buildings', record.id, existing.id)
    } else {
      const created = await db.building.create({
        data: {
          number: record.number,
          street: record.street,
          zip: record.zip,
          ...data,
          congregationId,
        },
      })
      idMap.set('buildings', record.id, created.id)
    }
  }
}

type Position = { latitude: number | null; longitude: number | null }

/** The positions of each entrance's buildings, by archived ids. One linked twice counts once, as in the database. */
async function buildingPositionsByEntrance(zip: JsZip): Promise<Map<number, Map<number, Position>>> {
  const buildings = await readNdjsonFile<{ id: number } & Position>(zip, 'buildings')
  const positions = new Map(buildings.map(building => [building.id, building]))
  const byEntrance = new Map<number, Map<number, Position>>()
  for (const link of await readNdjsonFile<{ buildingId: number; entranceId: number }>(zip, 'building-entrance-links')) {
    const position = positions.get(link.buildingId)
    if (position == null) continue
    const ofEntrance = byEntrance.get(link.entranceId) ?? new Map<number, Position>()
    byEntrance.set(link.entranceId, ofEntrance.set(link.buildingId, position))
  }
  return byEntrance
}

/**
 * Restores the entrances. No archive carries an entrance's position, the centre of its placed buildings: worked out
 * here, or the territory editor's map would leave it out until one of its buildings is edited.
 */
export async function importBuildingEntrances(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
  kinds: ImportedKinds,
): Promise<void> {
  const records = await readNdjsonFile<{
    id: number
    kind: string
    shopKind: string
    homes: number | null
    phones: number | null
    liberals: number | null
    access: number | null
    isPMR: boolean | null
    isOpenEarly: boolean | null
    isMailboxOpen: boolean | null
    notes: string
  }>(zip, 'building-entrances')
  const positions = await buildingPositionsByEntrance(zip)

  for (const record of records) {
    const centre = computeEntranceCentroid([...(positions.get(record.id)?.values() ?? [])])
    const created = await db.buildingEntrance.create({
      data: {
        ...kindOf(record.kind, kinds),
        shopKind: record.shopKind,
        homes: record.homes,
        phones: record.phones,
        liberals: record.liberals,
        access: record.access,
        isPMR: record.isPMR,
        isOpenEarly: record.isOpenEarly,
        isMailboxOpen: record.isMailboxOpen,
        notes: record.notes,
        latitude: centre?.latitude ?? null,
        longitude: centre?.longitude ?? null,
        congregationId,
      },
    })
    idMap.set('building-entrances', record.id, created.id)
  }
}

/** Homes or businesses, or the type of the congregation it was surveyed for, by its key in the archive. */
function kindOf(kind: string, kinds: ImportedKinds) {
  const key = surveyedKeyOf(kind)
  if (key == null) return { kind: kind as EntranceKind }
  const own = kinds.get(key)
  if (own == null) throw new Error(`The archive has entrances of a type it doesn’t describe: ${kind}`)
  return { territoryKindId: own.id }
}

export async function importBuildingAccesses(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ id: number; entranceId: number; type: number; position: number }>(
    zip,
    'building-accesses',
  )
  for (const record of records) {
    const entranceId = idMap.getOptional('building-entrances', record.entranceId)
    if (!entranceId) continue

    const created = await db.buildingAccess.create({
      data: { entranceId, type: record.type, position: record.position, congregationId },
    })
    idMap.set('building-accesses', record.id, created.id)
  }
}

export async function importBuildingResidentialData(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{
    id: number
    buildingId: number
    entranceId: number
    homes: number | null
    phones: number | null
    liberals: number | null
  }>(zip, 'building-residential-data')

  for (const record of records) {
    const buildingId = idMap.getOptional('buildings', record.buildingId)
    const entranceId = idMap.getOptional('building-entrances', record.entranceId)
    if (!buildingId || !entranceId) continue

    await db.buildingResidentialData.upsert({
      where: { buildingId },
      update: { entranceId, homes: record.homes, phones: record.phones, liberals: record.liberals },
      create: {
        buildingId,
        entranceId,
        homes: record.homes,
        phones: record.phones,
        liberals: record.liberals,
        congregationId,
      },
    })
  }
}

export async function importTerritoryEntranceLinks(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ territoryId: number; entranceId: number }>(zip, 'territory-entrance-links')
  for (const record of records) {
    const territoryId = idMap.getOptional('territories', record.territoryId)
    const entranceId = idMap.getOptional('building-entrances', record.entranceId)
    if (!territoryId || !entranceId) continue

    await db.territory.update({
      where: { id_congregationId: { id: territoryId, congregationId } },
      data: { entrances: { connect: { id: entranceId } } },
    })
  }
}

export async function importBuildingEntranceLinks(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ buildingId: number; entranceId: number }>(zip, 'building-entrance-links')
  for (const record of records) {
    const buildingId = idMap.getOptional('buildings', record.buildingId)
    const entranceId = idMap.getOptional('building-entrances', record.entranceId)
    if (!buildingId || !entranceId) continue

    await db.building.update({
      where: { id_congregationId: { id: buildingId, congregationId } },
      data: { entrances: { connect: { id: entranceId } } },
    })
  }
}

/**
 * The archive's date when it has one. An older archive has none: a building the last sync listed
 * counts as seen now, any other as never listed. Same rule as the migration that introduced the
 * column (20261110100000_add_building_sync_runs), so restoring an old backup and migrating live
 * data give the same « Manquants ».
 */
function lastSeenInSource(record: { inOpenData: boolean; lastSeenInSourceAt?: string | null }, importedAt: Date) {
  if (record.lastSeenInSourceAt !== undefined) {
    return record.lastSeenInSourceAt ? new Date(record.lastSeenInSourceAt) : null
  }
  return record.inOpenData ? importedAt : null
}
