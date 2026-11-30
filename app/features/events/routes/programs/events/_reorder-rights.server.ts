import type { ScheduleKind } from '~/features/events/model/schedule.type'
import { changeableScheduleIds } from '~/features/events/server/schedule-changes.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'

/**
 * Whether the caller may reorder the items of the event's schedules of that kind (user, 2026-11-30): ordering is a
 * schedule's structure, « Gérer »'s or its template's responsible's (canChangeSchedule), never « Attribuer » alone. A
 * duties reorder naming its schedule asks for that one; naming none, for every duties schedule of the event. An event
 * holding none of that kind is the managers' alone.
 */
export async function mayReorder(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  asked: { userId: number; congregationId: number },
  eventId: number,
  kind: ScheduleKind,
  scheduleId: number | null = null,
): Promise<boolean> {
  const { userId, congregationId } = asked
  const schedules = await db.schedule.findMany({
    where: { eventId, congregationId },
    select: { id: true, kind: true },
  })
  const reordered = schedules
    .filter(schedule => schedule.kind === kind && (scheduleId == null || schedule.id === scheduleId))
    .map(schedule => schedule.id)
  if (reordered.length === 0) return can(Permission.CanManagePrograms)
  const changeable = await changeableScheduleIds(db, can, userId, reordered, congregationId)
  return reordered.every(id => changeable.has(id))
}
