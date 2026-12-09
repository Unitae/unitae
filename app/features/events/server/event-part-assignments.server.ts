import { roomBeingAssigned } from '~/features/events/model/part-rooms'
import { getPartAssignmentAllowedRoleIds, resolveEligibleUserIds } from '~/features/events/server/allowed-roles.server'
import {
  type AssignedItem,
  auditHolderChanges,
  type HolderChange,
} from '~/features/events/server/assignment-audit.server'
import {
  checkEligibleForRole,
  checkExternalSpeakerValid,
  checkParticipantsDistinct,
  DAY_OFF_MESSAGE,
  PROGRAMME_ASSIGNMENT_ERRORS,
} from '~/features/events/server/event-part.policy'
import { checkDayOffConflict, itemIsPublished, lockItemRow } from '~/features/events/server/event-part-checks.server'
import { PART_ITEMS } from '~/features/events/server/item-projection.server'
import { inAnotherRoom, PART_ROOMS, writeRoom } from '~/features/events/server/part-room-writes.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

interface PartHolders {
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
}

/** The speaker's and the reader's slot, as they were and as they are now, for the audit of who was given or taken off. */
function partChanges(before: PartHolders, after: PartHolders): HolderChange[] {
  const speakerOf = (held: PartHolders) =>
    held.externalSpeakerId != null
      ? { externalSpeakerId: held.externalSpeakerId }
      : held.assigneeId != null
        ? { memberId: held.assigneeId }
        : null
  const readerOf = (held: PartHolders) => (held.assistantId != null ? { memberId: held.assistantId } : null)
  return [
    { role: 'speaker', before: speakerOf(before), after: speakerOf(after) },
    { role: 'reader', before: readerOf(before), after: readerOf(after) },
  ]
}

function partSubject(
  part: { id: number; name: string; eventId: number; event: { name: string } },
  congregationId: number,
  actorId: number,
): AssignedItem {
  return {
    itemId: part.id,
    kind: 'part',
    eventId: part.eventId,
    event: part.event.name,
    item: part.name,
    congregationId,
    actorId,
  }
}

// Runs the per-participant checks used by assignPart for both speaker and
// reader. Returns a Rejection on hard failure (ineligible role, or day-off
// on a published schedule) or a hasConflict flag the caller ORs together for the
// eventual `data.hasConflict` write.
async function checkPartParticipant(
  db: TransactionClient,
  args: {
    assignmentId: number
    participantId: number | null
    roleKind: 'speaker' | 'reader'
    event: { startDate: Date; endDate: Date }
    congregationId: number
    isPublished: boolean
  },
): Promise<{ error: string } | { hasConflict: boolean }> {
  const { assignmentId, participantId, roleKind, event, congregationId, isPublished } = args
  if (participantId == null) return { hasConflict: false }

  const allowed = await getPartAssignmentAllowedRoleIds(db, assignmentId, roleKind, congregationId)
  const eligible = await resolveEligibleUserIds(db, allowed, congregationId)
  const ineligible = checkEligibleForRole(eligible, participantId, roleKind)
  if (ineligible) return ineligible

  if (await checkDayOffConflict(db, participantId, event.startDate, event.endDate, congregationId)) {
    if (isPublished) return { error: DAY_OFF_MESSAGE[roleKind] }
    return { hasConflict: true }
  }
  return { hasConflict: false }
}

export async function assignPart(
  db: TransactionClient,
  assignmentId: number,
  assigneeId: number | null,
  assistantId: number | null,
  externalSpeakerId: number | null,
  topic: string,
  congregationId: number,
  actorId: number,
  durationMin: number | null = null,
  /** The room being assigned (parallel rooms); none, the part's only or main room. */
  roomId: number | null = null,
) {
  await lockItemRow(db, assignmentId, congregationId)
  const existing = await db.item.findFirst({
    where: { id: assignmentId, congregationId, ...PART_ITEMS },
    include: { event: true, schedule: { select: { status: true } }, ...PART_ROOMS },
  })
  // Inlined so TS narrows `existing` for the rest of the writer; the shared
  // message lives in PROGRAMME_ASSIGNMENT_ERRORS so both writers stay in sync.
  if (!existing) return { error: PROGRAMME_ASSIGNMENT_ERRORS.assignmentNotFound }
  // The room being assigned: one of the part's (a room it does not hold is not found).
  const rows = existing.rooms ?? [] // a part read before rooms (none) is written on the item, as before
  const row = roomBeingAssigned(rows, roomId)
  if (roomId != null && row == null) return { error: PROGRAMME_ASSIGNMENT_ERRORS.assignmentNotFound }
  const held = row ?? existing
  const others = rows.filter(each => each !== row)

  // Captured before the update: the route diffs old and new to decide whom to notify (assigned / unassigned).
  const previousAssigneeId = held.assigneeId
  const previousAssistantId = held.assistantId

  const cleanTopic = sanitizeText(topic)

  if (externalSpeakerId != null) {
    // A deleted speaker is never assignable; a retired one only stays where they already are.
    const speaker = await db.externalSpeaker.findFirst({
      where: { id: externalSpeakerId, congregationId, anonymizedAt: null },
      select: { archivedAt: true },
    })
    const invalidSpeaker = checkExternalSpeakerValid(speaker, held.externalSpeakerId === externalSpeakerId)
    if (invalidSpeaker) return invalidSpeaker
    if (inAnotherRoom(others, { assigneeId: null, assistantId: null, externalSpeakerId })) {
      return { error: PROGRAMME_ASSIGNMENT_ERRORS.alreadyInAnotherRoom }
    }

    const people = { assigneeId: null, assistantId: null, externalSpeakerId, hasConflict: false }
    const assignment = await writeRoom(db, assignmentId, congregationId, row, people, {
      topic: cleanTopic,
      durationMin,
    })
    await auditHolderChanges(
      db,
      partSubject(existing, congregationId, actorId),
      partChanges(held, { assigneeId: null, assistantId: null, externalSpeakerId }),
    )
    return { assignment, previousAssigneeId, previousAssistantId }
  }

  const notDistinct = checkParticipantsDistinct(assigneeId, assistantId)
  if (notDistinct) return notDistinct
  if (inAnotherRoom(others, { assigneeId, assistantId, externalSpeakerId: null })) {
    return { error: PROGRAMME_ASSIGNMENT_ERRORS.alreadyInAnotherRoom }
  }

  // On a published schedule we still block day-off overlaps outright — silently
  // scheduling a publisher on top of a known absence on a public programme is
  // exactly the kind of surprise we want to avoid. On a draft the manager is
  // building it, so we save with hasConflict=true and let the publishing
  // refusal surface it. The item's own schedule decides, not the event.
  const isPublished = itemIsPublished(existing, congregationId)

  const speakerCheck = await checkPartParticipant(db, {
    assignmentId,
    participantId: assigneeId,
    roleKind: 'speaker',
    event: existing.event,
    congregationId,
    isPublished,
  })
  if ('error' in speakerCheck) return speakerCheck

  const readerCheck = await checkPartParticipant(db, {
    assignmentId,
    participantId: assistantId,
    roleKind: 'reader',
    event: existing.event,
    congregationId,
    isPublished,
  })
  if ('error' in readerCheck) return readerCheck

  const hasConflict = speakerCheck.hasConflict || readerCheck.hasConflict

  const people = { assigneeId, assistantId, externalSpeakerId: null, hasConflict }
  const assignment = await writeRoom(db, assignmentId, congregationId, row, people, { topic: cleanTopic, durationMin })
  await auditHolderChanges(
    db,
    partSubject(existing, congregationId, actorId),
    partChanges(held, { assigneeId, assistantId, externalSpeakerId: null }),
  )

  return { assignment, previousAssigneeId, previousAssistantId }
}

export async function unassignPart(
  db: TransactionClient,
  assignmentId: number,
  congregationId: number,
  actorId: number,
  /** The room being freed (parallel rooms); none, the part's only or main room. */
  roomId: number | null = null,
) {
  await lockItemRow(db, assignmentId, congregationId)
  const existing = await db.item.findFirst({
    where: { id: assignmentId, congregationId, ...PART_ITEMS },
    select: {
      id: true,
      name: true,
      eventId: true,
      event: { select: { name: true } },
      assigneeId: true,
      assistantId: true,
      externalSpeakerId: true,
      ...PART_ROOMS,
    },
  })
  if (!existing) return null
  const row = roomBeingAssigned(existing.rooms ?? [], roomId)
  if (roomId != null && row == null) return null
  const held = row ?? existing

  const none = { assigneeId: null, assistantId: null, externalSpeakerId: null, hasConflict: false }
  const assignment = await writeRoom(db, assignmentId, congregationId, row, none)
  await auditHolderChanges(
    db,
    partSubject(existing, congregationId, actorId),
    partChanges(held, { assigneeId: null, assistantId: null, externalSpeakerId: null }),
  )

  return { assignment, previousAssigneeId: held.assigneeId, previousAssistantId: held.assistantId }
}

export { checkDayOffConflict, lockItemRow } from '~/features/events/server/event-part-checks.server'
export { getEventProgramme } from '~/features/events/server/event-programme.queries'
export { assignServicePart, unassignServicePart } from '~/features/events/server/event-service-assignments.server'
