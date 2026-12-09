import { previousHolder } from '~/features/events/model/assignee-text'
import {
  getServicePartAssignmentAllowedRoleIds,
  resolveEligibleUserIds,
} from '~/features/events/server/allowed-roles.server'
import { type AssignedItem, auditHolderChanges, dutyHolderOf } from '~/features/events/server/assignment-audit.server'
import {
  checkEligibleForRole,
  DAY_OFF_MESSAGE,
  PROGRAMME_ASSIGNMENT_ERRORS,
} from '~/features/events/server/event-part.policy'
import { checkDayOffConflict, itemIsPublished, lockItemRow } from '~/features/events/server/event-part-checks.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** The duty as the audit names it: its id, its event and its name. */
export function dutySubject(
  duty: { id: number; name: string; eventId: number; event: { name: string } },
  congregationId: number,
  actorId: number,
): AssignedItem {
  return {
    itemId: duty.id,
    kind: 'duty',
    eventId: duty.eventId,
    event: duty.event.name,
    item: duty.name,
    congregationId,
    actorId,
  }
}

export async function assignServicePart(
  db: TransactionClient,
  assignmentId: number,
  assigneeId: number | null,
  congregationId: number,
  actorId: number,
) {
  await lockItemRow(db, assignmentId, congregationId)
  const existing = await db.item.findFirst({
    where: { id: assignmentId, congregationId, ...SERVICE_ITEMS },
    include: { event: true, schedule: { select: { status: true } } },
  })
  if (!existing) return { error: PROGRAMME_ASSIGNMENT_ERRORS.assignmentNotFound }

  const previousAssigneeId = existing.assigneeId

  // As assignPart: the item's own schedule decides.
  const isPublished = itemIsPublished(existing, congregationId)
  let hasConflict = false

  if (assigneeId != null) {
    const allowed = await getServicePartAssignmentAllowedRoleIds(db, assignmentId, congregationId)
    const eligible = await resolveEligibleUserIds(db, allowed, congregationId)
    const ineligible = checkEligibleForRole(eligible, assigneeId, 'servant')
    if (ineligible) return ineligible
    if (await checkDayOffConflict(db, assigneeId, existing.event.startDate, existing.event.endDate, congregationId)) {
      if (isPublished) return { error: DAY_OFF_MESSAGE.servant }
      hasConflict = true
    }
  }

  const assignment = await db.item.update({
    where: { id_congregationId: { id: assignmentId, congregationId } },
    data: { assigneeId, assigneeGroupId: null, assigneeText: null, hasConflict },
  })
  await auditHolderChanges(db, dutySubject(existing, congregationId, actorId), [
    { before: dutyHolderOf(existing), after: assigneeId == null ? null : { memberId: assigneeId } },
  ])

  return { assignment, previousAssigneeId, previous: previousHolder(existing) }
}

export async function unassignServicePart(
  db: TransactionClient,
  assignmentId: number,
  congregationId: number,
  actorId: number,
) {
  await lockItemRow(db, assignmentId, congregationId)
  const existing = await db.item.findFirst({
    where: { id: assignmentId, congregationId, ...SERVICE_ITEMS },
    select: {
      id: true,
      name: true,
      eventId: true,
      event: { select: { name: true } },
      assigneeId: true,
      assigneeGroupId: true,
      assigneeText: true,
    },
  })
  if (!existing) return null

  const assignment = await db.item.update({
    where: { id_congregationId: { id: assignmentId, congregationId } },
    data: { assigneeId: null, assigneeGroupId: null, assigneeText: null, hasConflict: false },
  })
  await auditHolderChanges(db, dutySubject(existing, congregationId, actorId), [
    { before: dutyHolderOf(existing), after: null },
  ])

  return { assignment, previousAssigneeId: existing.assigneeId, previous: existing }
}
