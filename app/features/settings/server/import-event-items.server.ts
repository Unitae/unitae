import type JsZip from 'jszip'
import { ScheduleKind, type ScheduleKind as ScheduleKindType } from '~/features/events'
import { DUTY_SLOT, type UnattachedItem } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { EntityIdMap } from './data-transfer.type'
import { carriesMeetingRooms } from './import-meeting-rooms.server'
import { scheduleOfItem } from './import-schedules.server'
import { slotOfPartKind } from './import-template-items.server'
import { fallbackServiceOrders, readNdjsonFile } from './ndjson-archive'

/**
 * The meeting items of an archive: its parts and duties restored straight onto items of their event (plan 9c), with no
 * old row written. The id map keeps the archive's part and duty ids, pointing at the items. An item the archive gave no
 * schedule of its event's kind is returned, for settleImportedSchedules to attach to one.
 */

/** A part or a duty whose schedule did not come, by its archived schedule (see scheduleOfItem). */
function unscheduled(itemId: number, eventId: number, scheduleId: number | null, kind: ScheduleKindType) {
  return scheduleId == null ? [{ itemId, eventId, kind }] : []
}

export async function importEventParts(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<UnattachedItem[]> {
  const records = await readNdjsonFile<{
    id: number
    topic: string
    note: string
    hasConflict: boolean
    name: string
    section: string
    track: string
    trackOrder?: number | null
    order: number
    durationMin: number | null
    eventId: number
    partId: number | null
    presetId?: number | null
    assigneeId: number | null
    assistantId: number | null
    allowExternalSpeaker?: boolean
    externalSpeakerId?: number | null
    scheduleId?: number | null
  }>(zip, 'programme-part-assignments')
  const missing: UnattachedItem[] = []
  // A 2.24 archive's copies for older versions (negative ids) come back as rooms instead (importMeetingRooms).
  const roomsApart = carriesMeetingRooms(zip)
  // Main-room copies first: one in another room met first would name the meeting's still unnamed main room after it.
  for (const record of [...records].sort((a, b) => Number((a.trackOrder ?? 1) > 1) - Number((b.trackOrder ?? 1) > 1))) {
    if (roomsApart && record.id < 0) continue
    const eventId = idMap.getOptional('events', record.eventId)
    if (!eventId) continue

    // Null before 2.21, or when its schedule did not come or is not one of this event's programmes:
    // settleImportedSchedules gives it one.
    const scheduleId = scheduleOfItem(idMap, record.scheduleId, eventId, 'programme')
    const created = await db.item.create({
      data: {
        topic: record.topic,
        note: record.note,
        hasConflict: record.hasConflict,
        name: record.name,
        section: record.section,
        track: record.track,
        trackOrder: record.trackOrder ?? null,
        order: record.order,
        durationMin: record.durationMin,
        eventId,
        scheduleId,
        // The template item the part copies, its own: the archive's part id resolves to it.
        templateItemId: idMap.getOptional('programme-template-parts', record.partId),
        // Absent in pre-2.5 archives, which resolves to null — the part simply arrives with no kind.
        presetId: idMap.getOptional('part-presets', record.presetId),
        assigneeId: idMap.getOptional('members', record.assigneeId),
        assistantId: idMap.getOptional('members', record.assistantId),
        allowExternalSpeaker: record.allowExternalSpeaker ?? false,
        externalSpeakerId: idMap.getOptional('external-speakers', record.externalSpeakerId),
        congregationId,
      },
    })
    idMap.set('programme-part-assignments', record.id, created.id)
    missing.push(...unscheduled(created.id, eventId, scheduleId, ScheduleKind.Programme))
  }
  return missing
}

export async function importEventServiceParts(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<UnattachedItem[]> {
  const records = await readNdjsonFile<{
    id: number
    note: string
    hasConflict: boolean
    name: string
    eventId: number
    servicePartId: number | null
    presetId?: number | null
    assigneeId: number | null
    order?: number
    scheduleId?: number | null
  }>(zip, 'programme-service-role-assignments')
  const missing: UnattachedItem[] = []

  const fallback = fallbackServiceOrders(records, record => record.eventId)
  for (const record of records) {
    const eventId = idMap.getOptional('events', record.eventId)
    if (!eventId) continue

    const scheduleId = scheduleOfItem(idMap, record.scheduleId, eventId, 'duty')
    const created = await db.item.create({
      data: {
        note: record.note,
        hasConflict: record.hasConflict,
        name: record.name,
        order: record.order ?? fallback.get(record.id) ?? 0,
        eventId,
        scheduleId,
        templateItemId: idMap.getOptional('programme-template-service-roles', record.servicePartId),
        presetId: idMap.getOptional('part-presets', record.presetId),
        assigneeId: idMap.getOptional('members', record.assigneeId),
        congregationId,
      },
    })
    idMap.set('programme-service-role-assignments', record.id, created.id)
    missing.push(...unscheduled(created.id, eventId, scheduleId, ScheduleKind.Duty))
  }
  return missing
}

export async function importEventPartAllowedRoles(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ assignmentId: number; roleId: number; asKind: string }>(
    zip,
    'programme-part-assignment-allowed-roles',
  )
  const data: { itemId: number; roleId: number; slot: string; congregationId: number }[] = []

  for (const record of records) {
    const itemId = idMap.getOptional('programme-part-assignments', record.assignmentId)
    const roleId = idMap.getOptional('roles', record.roleId)
    if (!itemId || !roleId) continue
    data.push({ itemId, roleId, slot: slotOfPartKind(record.asKind), congregationId })
  }

  if (data.length > 0) {
    await db.itemAllowedRole.createMany({ data, skipDuplicates: true })
  }
}

export async function importEventServicePartAllowedRoles(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{ assignmentId: number; roleId: number }>(
    zip,
    'programme-service-role-assignment-allowed-roles',
  )
  const data: { itemId: number; roleId: number; slot: string; congregationId: number }[] = []

  for (const record of records) {
    const itemId = idMap.getOptional('programme-service-role-assignments', record.assignmentId)
    const roleId = idMap.getOptional('roles', record.roleId)
    if (!itemId || !roleId) continue
    data.push({ itemId, roleId, slot: DUTY_SLOT, congregationId })
  }

  if (data.length > 0) {
    await db.itemAllowedRole.createMany({ data, skipDuplicates: true })
  }
}
