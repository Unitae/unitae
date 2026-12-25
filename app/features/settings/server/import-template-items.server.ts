import type JsZip from 'jszip'
import { ScheduleKind } from '~/features/events'
import { DUTY_SLOT, ensureKindScheduleTemplate, ITEM_SLOT, type PartRoleKind } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { EntityIdMap } from './data-transfer.type'
import { fallbackServiceOrders, readNdjsonFile } from './ndjson-archive'

/**
 * The template items of an archive: its parts and duties restored straight onto the template items. Each
 * is written with its schedule template: the one its archive names (2.21 on), else its kind's first of the sort, made
 * when missing (ensureKindScheduleTemplate), never a null. The id map keeps the archive's part and duty ids, pointing
 * at the items.
 */

/** The kind of a schedule template of this congregation, cached for the restore. */
async function scheduleKindOf(
  db: TransactionClient,
  cache: Map<number, string>,
  scheduleTemplateId: number,
  congregationId: number,
): Promise<string> {
  const known = cache.get(scheduleTemplateId)
  if (known != null) return known
  const template = await db.scheduleTemplate.findFirstOrThrow({
    where: { id: scheduleTemplateId, congregationId },
    select: { kind: true },
  })
  cache.set(scheduleTemplateId, template.kind)
  return template.kind
}

/**
 * The schedule template a restored item is filed in: the one its archive names (2.21 on, the item's own), else, for an
 * archive from before, its kind's first schedule template of the sort (made when missing). Null when neither came: the
 * item is left out, as before. A part filed under a duty schedule template, or a duty under a programme one, is refused:
 * no export writes one.
 */
async function ownerOf(
  db: TransactionClient,
  idMap: EntityIdMap,
  record: { templateId?: number | null; scheduleTemplateId?: number | null },
  sort: 'part' | 'duty',
  kinds: Map<number, string>,
  congregationId: number,
): Promise<{ scheduleTemplateId: number } | null> {
  const expected = sort === 'part' ? ScheduleKind.Programme : ScheduleKind.Duty
  const scheduleTemplateId = idMap.getOptional('schedule-templates', record.scheduleTemplateId) ?? null
  if (scheduleTemplateId != null) {
    const kind = await scheduleKindOf(db, kinds, scheduleTemplateId, congregationId)
    if (kind !== expected) {
      throw new Error(
        `An archived ${sort === 'part' ? 'part' : 'duty'} is filed under a ${kind} schedule template: no export writes one`,
      )
    }
    return { scheduleTemplateId }
  }
  const kindId = record.templateId == null ? null : idMap.getOptional('programme-templates', record.templateId)
  if (kindId == null) return null
  const made = await ensureKindScheduleTemplate(db, kindId, congregationId, expected)
  return made == null ? null : { scheduleTemplateId: made }
}

export async function importTemplateParts(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{
    id: number
    name: string
    section: string
    track: string
    trackOrder?: number | null
    order: number
    durationMin: number | null
    /** The two below, from archive 2.49 on: what a part of no kind calls its speaker and its reader. */
    speakerLabel?: string | null
    readerLabel?: string | null
    allowExternalSpeaker: boolean
    templateId: number | null
    presetId?: number | null
    scheduleTemplateId?: number | null
  }>(zip, 'programme-template-parts')
  const kinds = new Map<number, string>()

  for (const record of records) {
    const owner = await ownerOf(db, idMap, record, 'part', kinds, congregationId)
    if (owner == null) continue

    const created = await db.templateItem.create({
      data: {
        name: record.name,
        section: record.section,
        track: record.track,
        trackOrder: record.trackOrder ?? null,
        order: record.order,
        durationMin: record.durationMin,
        speakerLabel: record.speakerLabel ?? null,
        readerLabel: record.readerLabel ?? null,
        allowExternalSpeaker: record.allowExternalSpeaker,
        // Absent in pre-2.5 archives, which resolves to null.
        presetId: idMap.getOptional('part-presets', record.presetId),
        // Its schedule template (never null): the archive's, or its kind's first of the sort.
        ...owner,
        congregationId,
      },
    })
    idMap.set('programme-template-parts', record.id, created.id)
  }
}

export async function importTemplateServiceParts(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{
    id: number
    name: string
    key: string
    templateId: number | null
    presetId?: number | null
    order?: number
    scheduleTemplateId?: number | null
  }>(zip, 'programme-template-service-roles')
  const kinds = new Map<number, string>()

  // Only pre-2.5 archives lack an order, and none of them has an item without a kind.
  const fallback = fallbackServiceOrders(records, record => record.templateId ?? 0)
  for (const record of records) {
    // A duty's key is what makes it a duty (templateItemKind): without one the item would be read as a part.
    if (record.key == null || record.key === '') {
      throw new Error('An archived duty has no key: no export writes one')
    }
    const owner = await ownerOf(db, idMap, record, 'duty', kinds, congregationId)
    if (owner == null) continue

    const created = await db.templateItem.create({
      data: {
        name: record.name,
        key: record.key,
        order: record.order ?? fallback.get(record.id) ?? 0,
        presetId: idMap.getOptional('part-presets', record.presetId),
        ...owner,
        congregationId,
      },
    })
    idMap.set('programme-template-service-roles', record.id, created.id)
  }
}

/** The slot a part's role takes on its item: a kind outside the two the app knows is refused, as the database did. */
export function slotOfPartKind(asKind: string): 'main' | 'second' {
  if (asKind !== 'speaker' && asKind !== 'reader') throw new Error('unknown allowed-role kind')
  return ITEM_SLOT[asKind as PartRoleKind]
}

export async function importTemplatePartAllowedRoles(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ partId: number; roleId: number; asKind: string }>(
    zip,
    'programme-template-part-allowed-roles',
  )
  const data: { itemId: number; roleId: number; slot: string; congregationId: number }[] = []

  for (const record of records) {
    const itemId = idMap.getOptional('programme-template-parts', record.partId)
    const roleId = idMap.getOptional('roles', record.roleId)
    if (!itemId || !roleId) continue
    data.push({ itemId, roleId, slot: slotOfPartKind(record.asKind), congregationId })
  }

  if (data.length > 0) {
    await db.templateItemAllowedRole.createMany({ data, skipDuplicates: true })
  }
}

export async function importTemplateServicePartAllowedRoles(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ servicePartId: number; roleId: number }>(
    zip,
    'programme-template-service-role-allowed-roles',
  )
  const data: { itemId: number; roleId: number; slot: string; congregationId: number }[] = []

  for (const record of records) {
    const itemId = idMap.getOptional('programme-template-service-roles', record.servicePartId)
    const roleId = idMap.getOptional('roles', record.roleId)
    if (!itemId || !roleId) continue
    data.push({ itemId, roleId, slot: DUTY_SLOT, congregationId })
  }

  if (data.length > 0) {
    await db.templateItemAllowedRole.createMany({ data, skipDuplicates: true })
  }
}
