import { ScheduleStatus } from '~/features/events/model/schedule.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'

const logger = createLogger('event-part-checks')

// Acquire a row-level lock on the assignment before the read+update sequence.
// Without this, two overlapping transactions both read `previousAssigneeId`
// under READ COMMITTED (Postgres default), both fire an "assigned"
// notification, and the loser silently gets a phantom email. The lock is
// released at transaction commit — routes wrap the whole action in
// `withScopeFromContext`, which is one transaction.
//
// SELECT on a non-existent row returns zero rows without blocking, so the
// caller's `findFirst`-then-branch shape still works.
export async function lockItemRow(db: TransactionClient, id: number, congregationId: number): Promise<void> {
  await db.$executeRaw`SELECT id FROM "Item" WHERE id = ${id} AND "congregationId" = ${congregationId} FOR UPDATE`
}

/**
 * Whether an item's schedule is published. An item outside any schedule counts as a draft, as members never see it
 * (VISIBLE_ITEM); every writer puts an item in one (eventScheduleId), so it is logged as the bug it is.
 */
export function itemIsPublished(
  item: { id: number; eventId: number; schedule: { status: string } | null },
  congregationId: number,
): boolean {
  if (item.schedule == null) {
    logger.warn('item outside any schedule: its conflicts are flagged, not refused', {
      itemId: item.id,
      eventId: item.eventId,
      congregationId,
    })
    return false
  }
  return item.schedule.status === ScheduleStatus.Published
}

// `memberId` is Member.id, the id assignments carry (assigneeId / assistantId). An absence declared from an account
// without a record has memberId null and never matches: such an account holds no assignments. The record is the one
// the row was written with; linking an account to a record, by hand or by a restore, moves its rows.
export async function checkDayOffConflict(
  db: TransactionClient,
  memberId: number,
  startDate: Date,
  endDate: Date,
  congregationId: number,
): Promise<boolean> {
  const conflictingAbsence = await db.absence.findFirst({
    where: { congregationId, memberId, startDate: { lte: endDate }, endDate: { gte: startDate } },
    select: { id: true },
  })

  return conflictingAbsence != null
}
