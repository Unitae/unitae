import { ScheduleKind } from '~/features/events/model/schedule.type'
import { scheduleRightsFor } from '~/features/events/server/schedule-rights.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { Permission } from '~/shared/types/permission'

/**
 * The event's schedules « Modifier la réunion » fills in place (D59): its duties schedules made from a schedule template
 * its kind marks « Dans le formulaire », each one the reader may fill (scheduleRightsFor: every duties schedule, or
 * those it answers for, in a fixed number of queries). A schedule the reader may not fill is left out, its drafts
 * included (D45). Each with its title: its own name, else its template's. In the event's order; none for an event with
 * no kind.
 */
export async function inFormSchedules(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  userId: number,
  event: { id: number; templateId: number | null },
  congregationId: number,
): Promise<{ id: number; name: string | null }[]> {
  if (event.templateId == null) return []
  const schedules = await db.schedule.findMany({
    where: {
      eventId: event.id,
      congregationId,
      kind: ScheduleKind.Duty,
      scheduleTemplate: { eventKinds: { some: { eventKindId: event.templateId, inForm: true } } },
    },
    select: { id: true, name: true, scheduleTemplate: { select: { name: true } } },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
  })
  if (schedules.length === 0) return []
  const rights = (await scheduleRightsFor(db, can, userId, [event], congregationId)).rightsOf.get(event.id)
  const fills = (id: number) => rights != null && (rights.canAssignServices || rights.fillsDuties.includes(id))
  return schedules
    .filter(schedule => fills(schedule.id))
    .map(schedule => ({ id: schedule.id, name: schedule.name ?? schedule.scheduleTemplate?.name ?? null }))
}

/** Whether a kind fills some duties schedule in the event form (D59): « Créer un nouvel évènement » then opens
 * that form. */
export async function kindFillsInForm(db: TransactionClient, kindId: number, congregationId: number): Promise<boolean> {
  const link = await db.eventKindScheduleTemplate.findFirst({
    where: { eventKindId: kindId, congregationId, inForm: true, scheduleTemplate: { kind: ScheduleKind.Duty } },
    select: { id: true },
  })
  return link != null
}
