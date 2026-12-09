import type { ScheduleKind } from '~/features/events/model/schedule.type'
import { schedulesOfEvent } from '~/features/events/server/event-rights-reads.queries'
import { changeableScheduleIds } from '~/features/events/server/schedule-changes.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'

const logger = createLogger('reorder-rights')

/**
 * Whether the caller may reorder the items of the event's schedules of that kind: ordering is a
 * schedule's structure, « Gérer »'s or its template's responsible's (canChangeSchedule), never « Attribuer » alone. A
 * duties reorder naming its schedule asks for that one; naming none, for every duties schedule of the event; a named schedule
 * that isn't one of the event's of that kind is refused to all. An event holding none of that kind is the managers' alone.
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
  const schedules = await schedulesOfEvent(db, eventId, congregationId)
  const reordered = schedules
    .filter(schedule => schedule.kind === kind && (scheduleId == null || schedule.id === scheduleId))
    .map(schedule => schedule.id)
  if (scheduleId != null && reordered.length === 0) {
    logger.warn('reorder refused: the schedule is not this event’s', { eventId, kind, scheduleId, ...asked })
    return false
  }
  if (reordered.length === 0) return can(Permission.CanManagePrograms)
  const changeable = await changeableScheduleIds(db, can, userId, reordered, congregationId)
  const allowed = reordered.every(id => changeable.has(id))
  if (!allowed) logger.warn('reorder refused: may not change the schedule', { eventId, kind, scheduleId, ...asked })
  return allowed
}
