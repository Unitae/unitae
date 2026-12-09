import { ScheduleKind } from '~/features/events/model/schedule.type'
import { setPartAssignmentAllowedRoles } from '~/features/events/server/allowed-roles.server'
import { PART_ITEMS } from '~/features/events/server/item-projection.server'
import { cancelPendingAssignmentNotices } from '~/features/events/server/pending-notices.server'
import { eventScheduleId } from '~/features/events/server/schedules.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

const NO_ROLE_CHANGE = { added: [] as number[], removed: [] as number[] }

/**
 * Write the slots the caller actually managed.
 *
 * Undefined and [] are different: [] is "the editor offered a selection and it
 * is empty" and clears the slot's rows, undefined is "this caller does not
 * manage eligibility" and leaves them alone.
 */
async function writePartAllowedRoles(
  db: TransactionClient,
  itemId: number,
  desired: { speaker?: number[]; reader?: number[] },
  congregationId: number,
  actorId: number,
): Promise<void> {
  const speakerDiff = desired.speaker
    ? await setPartAssignmentAllowedRoles(db, itemId, 'speaker', desired.speaker, congregationId)
    : NO_ROLE_CHANGE
  const readerDiff = desired.reader
    ? await setPartAssignmentAllowedRoles(db, itemId, 'reader', desired.reader, congregationId)
    : NO_ROLE_CHANGE

  if (
    speakerDiff.added.length === 0 &&
    speakerDiff.removed.length === 0 &&
    readerDiff.added.length === 0 &&
    readerDiff.removed.length === 0
  ) {
    return
  }

  audit({
    action: AuditAction.PartAllowedRolesChanged,
    congregationId,
    actorId,
    entityType: 'Item',
    entityId: itemId,
    metadata: { speaker: speakerDiff, reader: readerDiff },
  })
}

export async function addPartAssignment(
  db: TransactionClient,
  data: {
    eventId: number
    name: string
    section: string
    track: string
    trackOrder?: number | null
    order: number
    durationMin: number | null
    allowExternalSpeaker: boolean
    speakerLabel?: string | null
    readerLabel?: string | null
    // Which kind of assignment this is. Nullable and settable per event, not
    // only per template: the ministry parts ("1re partie"…) are a different
    // kind each week, so the template cannot decide it for them.
    presetId?: number | null
    // Optional on purpose — see writePartAllowedRoles.
    allowedSpeakerRoleIds?: number[]
    allowedReaderRoleIds?: number[]
    congregationId: number
  },
  actorId: number,
) {
  const { allowedSpeakerRoleIds, allowedReaderRoleIds, ...createData } = data
  const scheduleId = await eventScheduleId(db, data.eventId, ScheduleKind.Programme, data.congregationId)
  const assignment = await db.item.create({ data: { ...createData, scheduleId } })

  await writePartAllowedRoles(
    db,
    assignment.id,
    { speaker: allowedSpeakerRoleIds, reader: allowedReaderRoleIds },
    data.congregationId,
    actorId,
  )

  return assignment
}

/** Removes a part, with the notices still waiting for it. */
export async function deletePartAssignment(db: TransactionClient, id: number, congregationId: number) {
  await cancelPendingAssignmentNotices(db, congregationId, [id])
  return db.item.delete({ where: { id_congregationId: { id, congregationId } } })
}

export async function updatePartAssignment(
  db: TransactionClient,
  id: number,
  data: {
    name: string
    section: string
    // Left out with « Où » (its rooms are its rows).
    track?: string
    trackOrder?: number | null
    order: number
    durationMin: number | null
    allowExternalSpeaker: boolean
    speakerLabel?: string | null
    readerLabel?: string | null
    presetId?: number | null
    // Optional on purpose — see writePartAllowedRoles.
    allowedSpeakerRoleIds?: number[]
    allowedReaderRoleIds?: number[]
  },
  congregationId: number,
  actorId: number,
) {
  const { allowedSpeakerRoleIds, allowedReaderRoleIds, track, trackOrder, ...updateData } = data
  // A part held in several rooms keeps its « Salle » and order: its rooms are its rows, which they cannot move.
  const inRooms = (await db.itemRoom.count({ where: { itemId: id, congregationId } })) > 1
  const assignment = await db.item.update({
    where: { id_congregationId: { id, congregationId } },
    data: inRooms ? updateData : { ...updateData, track, trackOrder },
  })

  await writePartAllowedRoles(
    db,
    id,
    { speaker: allowedSpeakerRoleIds, reader: allowedReaderRoleIds },
    congregationId,
    actorId,
  )

  return assignment
}

/**
 * Puts an event's parts in the given order. Writes nothing and answers false when an id is not a part of this event:
 * the caller was authorised on this event, not on whichever event a posted id belongs to.
 */
export async function reorderPartAssignments(
  db: TransactionClient,
  congregationId: number,
  eventId: number,
  orderedIds: number[],
): Promise<boolean> {
  await db.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1, $2)', 1_000_003, congregationId)
  const owned = await db.item.count({ where: { id: { in: orderedIds }, eventId, congregationId, ...PART_ITEMS } })
  if (owned !== orderedIds.length || new Set(orderedIds).size !== orderedIds.length) return false

  for (let i = 0; i < orderedIds.length; i++) {
    await db.item.update({
      where: {
        id_congregationId: { id: orderedIds[i], congregationId },
      },
      data: { order: i * 5 },
    })
  }
  return true
}
