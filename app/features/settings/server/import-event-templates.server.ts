import type JsZip from 'jszip'
import type { KindRecurrence } from '~/features/events'
import {
  type AttendanceKind,
  defaultAttendanceKind,
  EventTemplateKey,
  isAttendanceKind,
  RESPONSIBILITY_SCOPES,
  ResponsibilityScope,
  seededHours,
} from '~/features/events'
import type { KindResponsibleRoles } from '~/features/events/index.server'
import { listDelegatableRoles } from '~/shared/domain/roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { fallbackServiceOrders, readNdjsonFile } from './ndjson-archive'
import { restoredLength, restoredResponsible, restoredRestriction } from './restored-kind.server'

const logger = createLogger('import-event-templates')

/**
 * The attendance kind an archived template carries, or null when it says nothing usable: absent (before 2.15), or a
 * kind this version does not know — then an existing template keeps its own and a new one gets its key's default,
 * never a silent « not counted ».
 */
function archivedKind(value: string | undefined, key: string, congregationId: number): AttendanceKind | null {
  if (value == null) return null
  if (isAttendanceKind(value)) return value
  logger.warn(`Unknown attendance kind "${value}" on template "${key}": kept the template's own or its default`, {
    congregationId,
  })
  return null
}

/**
 * The built-in type's old seeded French name reads as 20261203090000_freeform_kind_spelling renamed it, so restoring an
 * archive made before gives what migrating live data gave; any other name stays as the archive has it.
 */
function restoredName(record: { key: string; name: string }): string {
  return record.key === EventTemplateKey.Freeform && record.name === 'Autre événement' ? 'Autre évènement' : record.name
}

/**
 * Restores the archive's event types, and answers what it said of each one's recurrence, by restored kind id: the
 * weekday and hours an archive with no repetitions (2.33 or older) gives a recurring kind's first one (syncRecurringKinds),
 * never read back from the kind's own columns (8a-3a).
 */
export async function importEventTemplates(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<Map<number, KindRecurrence>> {
  const archivedRecurrence = new Map<number, KindRecurrence>()
  const records = await readNdjsonFile<{
    id: number
    name: string
    key: string
    description: string
    weekDay: number | null
    isRecurring: boolean
    color?: string
    /** From archive 2.15 on. */
    attendanceKind?: string
    /** From archive 2.16 on, for its recurrence only (recurrenceOf): never written on the kind (8a-3b). */
    startTime?: string
    endTime?: string
    /** From archive 2.26 on: the type's own responsible (D54). An older archive leaves an existing type's alone. */
    responsibleRoleId?: number | null
    /** From archive 2.32 on: its length (D14). An older archive leaves an existing type's alone. */
    wholeDays?: boolean
    durationDays?: number
  }>(zip, 'programme-templates')
  // Read once, when an archive names a responsible.
  let roles: Promise<Set<number>> | null = null
  const delegatable = () => {
    roles ??= listDelegatableRoles(db, congregationId).then(each => new Set(each.map(role => role.id)))
    return roles
  }

  for (const archived of records) {
    // An archive from before the day-off events were dropped has their template: it is not restored, and its events
    // come back as absences only (importEvents).
    if (archived.key === EventTemplateKey.DayOff) continue
    const record = { ...archived, name: restoredName(archived) }
    const kind = archivedKind(record.attendanceKind, record.key, congregationId)
    const existing = await db.eventTemplate.findFirst({ where: { key: record.key, congregationId } })
    const exists = existing != null
    const responsible = await restoredResponsible(record, { idMap, delegatable, congregationId, exists })
    const length = restoredLength(
      record,
      kind ?? existing?.attendanceKind ?? defaultAttendanceKind(record.key),
      existing,
    )
    if (existing) {
      await db.eventTemplate.update({
        where: { id_congregationId: { id: existing.id, congregationId } },
        data: {
          name: record.name,
          description: record.description,
          ...(record.color != null ? { color: record.color } : {}),
          // An archive from before attendance says nothing: the template keeps how it counts here.
          ...(kind != null ? { attendanceKind: kind } : {}),
          ...restoredRestriction(kind, existing),
          ...responsible,
          ...length,
        },
      })
      idMap.set('programme-templates', record.id, existing.id)
      archivedRecurrence.set(existing.id, recurrenceOf(record))
    } else {
      const created = await db.eventTemplate.create({
        data: {
          name: record.name,
          key: record.key,
          description: record.description,
          ...(record.color != null ? { color: record.color } : {}),
          // Same default as the migration gave existing templates.
          attendanceKind: kind ?? defaultAttendanceKind(record.key),
          ...responsible,
          ...length,
          congregationId,
        },
      })
      idMap.set('programme-templates', record.id, created.id)
      archivedRecurrence.set(created.id, recurrenceOf(record))
    }
  }
  return archivedRecurrence
}

/** A type's hours in an archive older than 2.16, which carries none, for a type the seed does not make. */
const UNSAID_HOURS = { startTime: '19:00', endTime: '21:00' }

/**
 * What the archive said of a kind's recurrence, read from the archive and the seed alone (8a-3b: the kind's own columns
 * are neither written nor read): its weekday and hours. An archive older than 2.16 carries no hours: a seeded meeting
 * takes the seed's, as the kind it lands on held them, any other type the hours a new type had.
 */
function recurrenceOf(record: {
  key: string
  weekDay: number | null
  startTime?: string
  endTime?: string
}): KindRecurrence {
  const unsaid = seededHours(record.key) ?? UNSAID_HOURS
  return {
    weekDay: record.weekDay,
    startTime: record.startTime ?? unsaid.startTime,
    endTime: record.endTime ?? unsaid.endTime,
    generatedUntil: null,
  }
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
    allowExternalSpeaker: boolean
    templateId: number | null
    presetId?: number | null
    scheduleTemplateId?: number | null
  }>(zip, 'programme-template-parts')

  for (const record of records) {
    const owner = ownerOf(idMap, record)
    if (owner == null) continue

    const created = await db.templatePart.create({
      data: {
        name: record.name,
        section: record.section,
        track: record.track,
        trackOrder: record.trackOrder ?? null,
        order: record.order,
        durationMin: record.durationMin,
        allowExternalSpeaker: record.allowExternalSpeaker,
        // Absent in pre-2.5 archives, which resolves to null.
        presetId: idMap.getOptional('part-presets', record.presetId),
        // Its schedule template: null before 2.21, or when it did not come (settleImportedSchedules gives it one).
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

  // Only pre-2.5 archives lack an order, and none of them has an item without a kind.
  const fallback = fallbackServiceOrders(records, record => record.templateId ?? 0)
  for (const record of records) {
    const owner = ownerOf(idMap, record)
    if (owner == null) continue

    const created = await db.templateServicePart.create({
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

/** The archive's responsible of each scope, by restored kind id, as it held them on the kind (plan 9a). */
export type KindResponsibles = Map<number, KindResponsibleRoles>

/**
 * Reads the archive's type-level responsibles, which a type no longer holds (plan 9a): handed on to the settle step,
 * which gives them to the schedule templates of an archive carrying none (2.20 and older), as migrating live data did.
 * Writes nothing.
 */
export async function importTemplateResponsibles(zip: JsZip, idMap: EntityIdMap): Promise<KindResponsibles> {
  const responsibles: KindResponsibles = new Map()
  const records = await readNdjsonFile<{
    id: number
    templateId: number
    roleId?: number
    userId?: number
    scope?: string
  }>(zip, 'programme-template-responsibles')

  // Pre-2.7 archives name a UserAccount instead of a role. There is no safe mapping back —
  // picking a role that user happens to hold would silently widen the delegation to everyone
  // else in it — so those rows are dropped and counted, the same way v2.5 preset-level
  // eligibility was. The file is still read so its presence never fails the import.
  let skippedLegacy = 0

  for (const record of records) {
    const templateId = idMap.getOptional('programme-templates', record.templateId)
    if (!templateId) continue

    if (record.roleId == null) {
      skippedLegacy += 1
      continue
    }

    const roleId = idMap.getOptional('roles', record.roleId)
    if (!roleId) continue

    // Pre-2.8 archives have no scope: their single row is the whole-event
    // delegation, which is exactly what 'programme' means. An unrecognised value
    // would fail the CHECK constraint mid-import, so it is normalised here.
    const scope = RESPONSIBILITY_SCOPES.find(s => s === record.scope) ?? ResponsibilityScope.Programme
    const roles = responsibles.get(templateId) ?? { programme: null, service: null }
    responsibles.set(templateId, {
      ...roles,
      [scope === ResponsibilityScope.Service ? 'service' : 'programme']: roleId,
    })
  }

  if (skippedLegacy > 0) {
    logger.info(
      `Skipped ${skippedLegacy} pre-2.7 template responsible row(s): they name a user, not a role. Re-assign them in the template settings.`,
    )
  }
  return responsibles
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
  const data: { partId: number; roleId: number; asKind: string; congregationId: number }[] = []

  for (const record of records) {
    const partId = idMap.getOptional('programme-template-parts', record.partId)
    const roleId = idMap.getOptional('roles', record.roleId)
    if (!partId || !roleId) continue
    data.push({ partId, roleId, asKind: record.asKind, congregationId })
  }

  if (data.length > 0) {
    await db.templatePartAllowedRole.createMany({ data, skipDuplicates: true })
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
  const data: { servicePartId: number; roleId: number; congregationId: number }[] = []

  for (const record of records) {
    const servicePartId = idMap.getOptional('programme-template-service-roles', record.servicePartId)
    const roleId = idMap.getOptional('roles', record.roleId)
    if (!servicePartId || !roleId) continue
    data.push({ servicePartId, roleId, congregationId })
  }

  if (data.length > 0) {
    await db.templateServicePartAllowedRole.createMany({ data, skipDuplicates: true })
  }
}

/**
 * Whose a template item is once restored: its kind's, with its schedule template when that came too; or, for an item
 * of a schedule template no kind uses (2.23, `templateId` null), that schedule template's alone. Null when its owner
 * did not come: the item is left out, as before.
 */
function ownerOf(
  idMap: EntityIdMap,
  record: { templateId: number | null; scheduleTemplateId?: number | null },
): { templateId: number | null; scheduleTemplateId: number | null } | null {
  const scheduleTemplateId = idMap.getOptional('schedule-templates', record.scheduleTemplateId) ?? null
  if (record.templateId == null) return scheduleTemplateId == null ? null : { templateId: null, scheduleTemplateId }
  const templateId = idMap.getOptional('programme-templates', record.templateId)
  return templateId ? { templateId, scheduleTemplateId } : null
}
