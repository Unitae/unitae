import { ScheduleKind } from '~/features/events/model/schedule.type'
import { canFillSchedule } from '~/features/events/server/schedule-rights.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { Permission } from '~/shared/types/permission'

/**
 * The event's schedules « Modifier la réunion » fills in place (D59): its duties schedules made from a schedule template
 * its kind marks « Dans le formulaire », each one the reader may fill (canFillSchedule, by its id). A schedule the reader
 * may not fill is left out, its drafts included (D45). In the event's order; none for an event with no kind.
 */
export async function inFormScheduleIds(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  userId: number,
  event: { id: number; templateId: number | null },
  congregationId: number,
): Promise<number[]> {
  if (event.templateId == null) return []
  const schedules = await db.schedule.findMany({
    where: {
      eventId: event.id,
      congregationId,
      kind: ScheduleKind.Duty,
      scheduleTemplate: { eventKinds: { some: { eventKindId: event.templateId, inForm: true } } },
    },
    select: { id: true },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
  })
  const filled = await Promise.all(
    schedules.map(async schedule =>
      (await canFillSchedule(db, can, userId, event, 'service', congregationId, schedule.id)) ? [schedule.id] : [],
    ),
  )
  return filled.flat()
}

/** Whether a kind fills some duties schedule in the event form (D59): « Une seule date » then opens that form. */
export async function kindFillsInForm(db: TransactionClient, kindId: number, congregationId: number): Promise<boolean> {
  const link = await db.eventKindScheduleTemplate.findFirst({
    where: { eventKindId: kindId, congregationId, inForm: true, scheduleTemplate: { kind: ScheduleKind.Duty } },
    select: { id: true },
  })
  return link != null
}
