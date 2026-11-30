import { PROGRAMME_ASSIGNMENT_ERRORS } from '~/features/events/server/event-part.policy'
import { lockItemRow } from '~/features/events/server/event-part-assignments.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// A duty held by a publisher group, or by free text (another congregation, an outside body), instead of a person
// (spec D13, D61): only where the duty allows it, never on a programme part. One holder at a time
// (Item_assignee_check): either clears the person and the other. No absence and no cadence for them (D24).

/** The longest text a duty takes: a congregation's or a body's name. */
export const ASSIGNEE_TEXT_MAX = 120

type Outcome = { error: string } | { assignment: { id: number }; previousAssigneeId: number | null }

async function dutyOf(db: TransactionClient, itemId: number, congregationId: number) {
  await lockItemRow(db, itemId, congregationId)
  return db.item.findFirst({
    where: { id: itemId, congregationId, ...SERVICE_ITEMS },
    select: { assigneeId: true, allowsGroup: true, allowsText: true },
  })
}

/** Gives a duty to a publisher group of the congregation, where the duty allows a group. */
export async function assignServiceGroup(
  db: TransactionClient,
  itemId: number,
  groupId: number,
  congregationId: number,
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
  return { assignment, previousAssigneeId: duty.assigneeId }
}

/** Gives a duty to free text, written as it is (trimmed), where the duty allows it. */
export async function assignServiceText(
  db: TransactionClient,
  itemId: number,
  text: string,
  congregationId: number,
): Promise<Outcome> {
  const duty = await dutyOf(db, itemId, congregationId)
  if (duty == null) return { error: PROGRAMME_ASSIGNMENT_ERRORS.assignmentNotFound }
  if (!duty.allowsText) return { error: PROGRAMME_ASSIGNMENT_ERRORS.textNotAllowed }
  const written = sanitizeText(text).trim().slice(0, ASSIGNEE_TEXT_MAX)
  if (written === '') return { error: PROGRAMME_ASSIGNMENT_ERRORS.textRequired }
  const assignment = await db.item.update({
    where: { id_congregationId: { id: itemId, congregationId } },
    data: { assigneeId: null, assigneeGroupId: null, assigneeText: written, hasConflict: false },
    select: { id: true },
  })
  return { assignment, previousAssigneeId: duty.assigneeId }
}
