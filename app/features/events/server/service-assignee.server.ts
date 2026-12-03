import {
  ASSIGNEE_TEXT_MAX,
  cleanAssigneeText,
  type PreviousHolder,
  previousHolder,
} from '~/features/events/model/assignee-text'
import type { GivenHolder } from '~/features/events/model/duty-holder'
import { PROGRAMME_ASSIGNMENT_ERRORS } from '~/features/events/server/event-part.policy'
import { assignServicePart, lockItemRow } from '~/features/events/server/event-part-assignments.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// A duty held by a publisher group, or by free text (another congregation, an outside body), instead of a person
// (spec D13, D61): only where the duty allows it, never on a programme part. One holder at a time
// (Item_assignee_check): either clears the person and the other. No absence and no cadence for them (D24).

type Outcome =
  | { error: string }
  | { assignment: { id: number }; previousAssigneeId: number | null; previous: PreviousHolder }

/** Gives a duty to who its form names: a person, a group, a text, or nobody. */
export function giveDuty(
  db: TransactionClient,
  itemId: number,
  holder: GivenHolder,
  congregationId: number,
  actorId: number,
): Promise<Outcome> {
  switch (holder.kind) {
    case 'group':
      return assignServiceGroup(db, itemId, holder.id, congregationId, actorId)
    case 'text':
      return assignServiceText(db, itemId, holder.text, congregationId, actorId)
    case 'person':
      return assignServicePart(db, itemId, holder.id, congregationId)
    case 'none':
      return assignServicePart(db, itemId, null, congregationId)
  }
}

async function dutyOf(db: TransactionClient, itemId: number, congregationId: number) {
  await lockItemRow(db, itemId, congregationId)
  return db.item.findFirst({
    where: { id: itemId, congregationId, ...SERVICE_ITEMS },
    select: { assigneeId: true, assigneeGroupId: true, assigneeText: true, allowsGroup: true, allowsText: true },
  })
}

/**
 * Gives a duty to a publisher group of the congregation, where the duty allows a group. `actorId` (who asks) and the
 * previous holder it returns are not used yet: whether and how to audit holder changes is still to be decided.
 */
export async function assignServiceGroup(
  db: TransactionClient,
  itemId: number,
  groupId: number,
  congregationId: number,
  _actorId: number,
): Promise<Outcome> {
  const duty = await dutyOf(db, itemId, congregationId)
  if (duty == null) return { error: PROGRAMME_ASSIGNMENT_ERRORS.assignmentNotFound }
  // One it already has stays, whatever it allows now (D61).
  if (!duty.allowsGroup && duty.assigneeGroupId !== groupId)
    return { error: PROGRAMME_ASSIGNMENT_ERRORS.groupNotAllowed }
  const group = await db.publisherGroup.findFirst({ where: { id: groupId, congregationId }, select: { id: true } })
  if (group == null) return { error: PROGRAMME_ASSIGNMENT_ERRORS.groupNotFound }
  const assignment = await db.item.update({
    where: { id_congregationId: { id: itemId, congregationId } },
    data: { assigneeId: null, assigneeGroupId: groupId, assigneeText: null, hasConflict: false },
    select: { id: true },
  })
  return { assignment, previousAssigneeId: duty.assigneeId, previous: previousHolder(duty) }
}

/**
 * Gives a duty to free text, cleaned as cleanAssigneeText cleans it, where the duty allows it. A text past
 * ASSIGNEE_TEXT_MAX is refused, never cut. `actorId`: see assignServiceGroup.
 */
export async function assignServiceText(
  db: TransactionClient,
  itemId: number,
  text: string,
  congregationId: number,
  _actorId: number,
): Promise<Outcome> {
  const duty = await dutyOf(db, itemId, congregationId)
  if (duty == null) return { error: PROGRAMME_ASSIGNMENT_ERRORS.assignmentNotFound }
  const written = cleanAssigneeText(text)
  if (!duty.allowsText && (written == null || duty.assigneeText !== written))
    return { error: PROGRAMME_ASSIGNMENT_ERRORS.textNotAllowed }
  if (written == null) return { error: PROGRAMME_ASSIGNMENT_ERRORS.textRequired }
  if (written.length > ASSIGNEE_TEXT_MAX) return { error: PROGRAMME_ASSIGNMENT_ERRORS.textTooLong }
  const assignment = await db.item.update({
    where: { id_congregationId: { id: itemId, congregationId } },
    data: { assigneeId: null, assigneeGroupId: null, assigneeText: written, hasConflict: false },
    select: { id: true },
  })
  return { assignment, previousAssigneeId: duty.assigneeId, previous: previousHolder(duty) }
}
