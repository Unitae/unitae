import { ScheduleKind } from '~/features/events/model/schedule.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// The reads the editor's and the reorder routes' rights ask of an event's schedules and items. Reads only: the rights
// themselves stay in the route helpers that call them.

/** The schedules an event holds, by id and kind. */
export function schedulesOfEvent(db: TransactionClient, eventId: number, congregationId: number) {
  return db.schedule.findMany({
    where: { eventId, congregationId },
    select: { id: true, kind: true },
  })
}

/** The first schedule template of that kind its event kind links, in the kind's order: the one a new schedule is made from. */
export function firstKindScheduleTemplateLink(
  db: TransactionClient,
  eventKindId: number,
  congregationId: number,
  kind: ScheduleKind,
) {
  return db.eventKindScheduleTemplate.findFirst({
    where: { eventKindId, congregationId, scheduleTemplate: { kind } },
    orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
    select: { scheduleTemplateId: true },
  })
}

/** The item with that id in the congregation, with the schedule it sits in and its event. */
export function itemPlacement(db: TransactionClient, itemId: number, congregationId: number) {
  return db.item.findFirst({
    where: { id: itemId, congregationId },
    select: { scheduleId: true, eventId: true },
  })
}

/** The first duties schedule of an event, in its order: the one a service of no schedule belongs to. */
export function firstDutiesSchedule(db: TransactionClient, eventId: number, congregationId: number) {
  return db.schedule.findFirst({
    where: { eventId, kind: ScheduleKind.Duty, congregationId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
}
