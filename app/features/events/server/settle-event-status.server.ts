import { EventStatus } from '~/features/events/model/event-status.type'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Gives events their schedules' status: released while any schedule is published, a draft once none is (D51). An
 * event holding no schedule keeps its status (D46). The caller holds the events' rows (lockEvent), so two schedules of
 * one event changing at once cannot leave it reading a draft with a schedule published.
 */
export async function settleEventStatus(db: TransactionClient, eventIds: number[], congregationId: number) {
  if (eventIds.length === 0) return
  const scoped = { id: { in: eventIds }, congregationId }
  await db.event.updateMany({
    where: {
      ...scoped,
      schedules: { some: { status: ScheduleStatus.Published } },
      status: { not: EventStatus.Released },
    },
    data: { status: EventStatus.Released },
  })
  await db.event.updateMany({
    where: {
      ...scoped,
      schedules: { some: {}, none: { status: ScheduleStatus.Published } },
      status: { not: EventStatus.Draft },
    },
    data: { status: EventStatus.Draft },
  })
}
