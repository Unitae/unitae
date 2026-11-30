import { ASSIGNEE_TEXT_MAX, cleanAssigneeText } from '~/features/events/model/assignee-text'
import { PROGRAMME_ASSIGNMENT_ERRORS } from '~/features/events/server/event-part.policy'
import { lockItemRow } from '~/features/events/server/event-part-assignments.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// A duty held by a publisher group, or by free text (another congregation, an outside body), instead of a person
// (spec D13, D61): only where the duty allows it, never on a programme part. One holder at a time
// (Item_assignee_check): either clears the person and the other. No absence and no cadence for them (D24).

/** Who held a duty before a write: a person, a group, a text, or no one. */
export interface PreviousHolder {
  assigneeId: number | null
  assigneeGroupId: number | null
  assigneeText: string | null
}

type Outcome =
  | { error: string }
  | { assignment: { id: number }; previousAssigneeId: number | null; previous: PreviousHolder }

async function dutyOf(db: TransactionClient, itemId: number, congregationId: number) {
  await lockItemRow(db, itemId, congregationId)
  return db.item.findFirst({
    where: { id: itemId, congregationId, ...SERVICE_ITEMS },
    select: { assigneeId: true, assigneeGroupId: true, assigneeText: true, allowsGroup: true, allowsText: true },
  })
}

/**
 * Gives a duty to a publisher group of the congregation, where the duty allows a group. `actorId` is who asks: the
 * audit of holder changes is still to be decided, so it is taken now and not yet written.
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
  if (!duty.allowsGroup) return { error: PROGRAMME_ASSIGNMENT_ERRORS.groupNotAllowed }
  const group = await db.publisherGroup.findFirst({ where: { id: groupId, congregationId }, select: { id: true } })
  if (group == null) return { error: PROGRAMME_ASSIGNMENT_ERRORS.groupNotFound }
  const assignment = await db.item.update({
    where: { id_congregationId: { id: itemId, congregationId } },
    data: { assigneeId: null, assigneeGroupId: groupId, assigneeText: null, hasConflict: false },
    select: { id: true },
  })
  return { assignment, previousAssigneeId: duty.assigneeId, previous: holderOf(duty) }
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
  if (!duty.allowsText) return { error: PROGRAMME_ASSIGNMENT_ERRORS.textNotAllowed }
  const written = cleanAssigneeText(text)
  if (written == null) return { error: PROGRAMME_ASSIGNMENT_ERRORS.textRequired }
  if (written.length > ASSIGNEE_TEXT_MAX) return { error: PROGRAMME_ASSIGNMENT_ERRORS.textTooLong }
  const assignment = await db.item.update({
    where: { id_congregationId: { id: itemId, congregationId } },
    data: { assigneeId: null, assigneeGroupId: null, assigneeText: written, hasConflict: false },
    select: { id: true },
  })
  return { assignment, previousAssigneeId: duty.assigneeId, previous: holderOf(duty) }
}

const holderOf = ({ assigneeId, assigneeGroupId, assigneeText }: PreviousHolder): PreviousHolder => ({
  assigneeId,
  assigneeGroupId,
  assigneeText,
})
