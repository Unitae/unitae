import { PROGRAMME_ASSIGNMENT_TYPE } from '~/features/events/server/notifications.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// The assignment notices still waiting out their half hour. Apart from notify-assignment, which sends: what the feature's
// barrel exports may read these, and reaching `notify` from there would close a cycle through the notifications registry.

/**
 * Cancels the assignment notices still waiting for these items: they are going, or going back to a draft, and nobody
 * should be told about them. Not those telling someone they no longer have one (a batch's): they had it, and do not.
 * Returns how many were cancelled. Never runs an empty `in: []`, which a refactor could turn into every pending notice
 * of the congregation.
 */
export async function cancelPendingAssignmentNotices(
  db: TransactionClient,
  congregationId: number,
  itemIds: number[],
): Promise<number> {
  if (itemIds.length === 0) return 0
  const result = await db.notificationEvent.updateMany({
    where: {
      congregationId,
      status: 'pending',
      type: { not: PROGRAMME_ASSIGNMENT_TYPE.unassigned },
      entityType: 'Item',
      entityId: { in: itemIds },
    },
    data: { status: 'cancelled', processedAt: new Date() },
  })
  return result.count
}

/**
 * Who among these targets has a « vous êtes assigné » still waiting out its debounce on these items. On a schedule's
 * first publication they were never told; after a withdraw and a republish they may have been, since sent notices
 * are cleaned up after seven days: the caller decides (deleteSchedule). Read before the notices are cancelled;
 * matched by item and by the account a notice goes to.
 */
export async function awaitingAssignedNotice<T extends { entityId: number; memberId: number }>(
  db: TransactionClient,
  congregationId: number,
  targets: T[],
): Promise<(target: T) => boolean> {
  if (targets.length === 0) return () => false
  const itemIds = [...new Set(targets.map(target => target.entityId))]
  const notices = await db.notificationEvent.findMany({
    where: {
      congregationId,
      status: 'pending',
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      recipientId: { not: null },
      entityType: 'Item',
      entityId: { in: itemIds },
    },
    select: { entityId: true, recipientId: true },
  })
  if (notices.length === 0) return () => false
  const accounts = await db.userAccount.findMany({
    where: { memberId: { in: [...new Set(targets.map(target => target.memberId))] }, congregationId },
    select: { id: true, memberId: true },
  })
  const memberOf = new Map(accounts.map(account => [account.id, account.memberId]))
  const keyOf = (notice: (typeof notices)[number]) => `${notice.entityId}:${memberOf.get(notice.recipientId ?? 0)}`
  const waiting = new Set(notices.map(keyOf))
  return target => waiting.has(`${target.entityId}:${target.memberId}`)
}

/**
 * Cancels the « votre groupe a une attribution » still waiting on these items: the group has them no more. Whoever leads
 * it by now, they go to those they were written for. Returns the items that had some: nobody had heard of those.
 */
export async function cancelPendingGroupNotices(
  db: TransactionClient,
  congregationId: number,
  itemIds: number[],
): Promise<Set<number>> {
  if (itemIds.length === 0) return new Set()
  const waiting = await db.notificationEvent.findMany({
    where: {
      congregationId,
      status: 'pending',
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      entityType: 'Item',
      entityId: { in: itemIds },
    },
    select: { id: true, entityId: true, payload: true },
  })
  const theirs = waiting.filter(notice => isGroupNotice(notice.payload))
  if (theirs.length === 0) return new Set()
  await db.notificationEvent.updateMany({
    where: { id: { in: theirs.map(notice => notice.id) }, congregationId, status: 'pending' },
    data: { status: 'cancelled', processedAt: new Date() },
  })
  return new Set(theirs.map(notice => notice.entityId))
}

/** Cancels those of every duty a group holds: it is about to be deleted, which leaves them open. */
export async function cancelNoticesOfGroup(db: TransactionClient, groupId: number, congregationId: number) {
  const items = await db.item.findMany({
    where: { assigneeGroupId: groupId, congregationId },
    select: { id: true },
  })
  await cancelPendingGroupNotices(
    db,
    congregationId,
    items.map(item => item.id),
  )
}

function isGroupNotice(payload: unknown): boolean {
  try {
    const read: unknown = typeof payload === 'string' ? JSON.parse(payload) : payload
    return typeof read === 'object' && read != null && 'group' in read && typeof read.group === 'string'
  } catch {
    return false
  }
}

/**
 * Whether the person was about to be told they no longer have the very assignment they are given again, at the same
 * moment and in the same slot: that notice goes, and there is nothing to tell. At another moment it goes too, and they are told the new one.
 * Only a batch's « annulée » waits; a single one has left.
 */
export async function takesBack(
  db: TransactionClient,
  ctx: {
    congregationId: number
    entityType: string
    entityId: number
    recipientId: number
    role: string
    event: { startDate: Date }
  },
) {
  const candidates = await db.notificationEvent.findMany({
    where: {
      congregationId: ctx.congregationId,
      type: PROGRAMME_ASSIGNMENT_TYPE.unassigned,
      entityType: ctx.entityType,
      entityId: ctx.entityId,
      recipientId: ctx.recipientId,
      status: 'pending',
    },
    select: { id: true, payload: true },
  })
  // The same slot: a reader made speaker is told of it, though they were about to hear they are reader no more.
  const waiting = candidates.find(notice => roleOf(notice.payload) === ctx.role)
  if (waiting == null) return false
  await db.notificationEvent.updateMany({
    where: { id: waiting.id, congregationId: ctx.congregationId, status: 'pending' },
    data: { status: 'cancelled', processedAt: new Date() },
  })
  return startOf(waiting.payload) === ctx.event.startDate.toISOString()
}

function roleOf(payload: unknown): string | null {
  try {
    const read: unknown = typeof payload === 'string' ? JSON.parse(payload) : payload
    return typeof read === 'object' && read != null && 'role' in read ? String(read.role) : null
  } catch {
    return null
  }
}

function startOf(payload: unknown): string | null {
  try {
    const read: unknown = typeof payload === 'string' ? JSON.parse(payload) : payload
    return typeof read === 'object' && read != null && 'startsAt' in read ? String(read.startsAt) : null
  } catch {
    return null
  }
}
