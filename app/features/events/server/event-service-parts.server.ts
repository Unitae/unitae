import type { DutyHolderKinds } from '~/features/events/model/duty-holder'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { setServicePartAssignmentAllowedRoles } from '~/features/events/server/allowed-roles.server'
import { auditDutyRights, NO_HOLDER_KINDS, setDutyHolderKinds } from '~/features/events/server/duty-holder-kinds.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import { cancelPendingAssignmentNotices } from '~/features/events/server/pending-notices.server'
import { eventScheduleId } from '~/features/events/server/schedules.server'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

export async function addServicePartAssignment(
  db: TransactionClient,
  data: {
    eventId: number
    name: string
    allowedRoleIds: number[]
    congregationId: number
    /**
     * The duties schedule it goes into, for an event holding several (one per template its kind uses): one of this
     * event's, refused otherwise. Without it, the event's first, made when it holds none.
     */
    scheduleId?: number | null
    /** Whether it may go to a group or a text; a person only without. */
    holders?: DutyHolderKinds
  },
  actorId: number,
) {
  const { allowedRoleIds, scheduleId: named, holders, ...createData } = data
  const scheduleId =
    named == null
      ? await eventScheduleId(db, data.eventId, ScheduleKind.Duty, data.congregationId)
      : await namedDutiesSchedule(db, data.eventId, named, data.congregationId)
  // After the services already there, a new one goes last: the named schedule's, or the event's.
  const last = await db.item.aggregate({
    where: {
      eventId: data.eventId,
      congregationId: data.congregationId,
      ...SERVICE_ITEMS,
      ...(named != null && { scheduleId }),
    },
    _max: { order: true },
  })
  const order = last._max.order == null ? 0 : last._max.order + 5
  const assignment = await db.item.create({ data: { ...createData, ...holders, order, scheduleId } })

  const diff = await setServicePartAssignmentAllowedRoles(db, assignment.id, allowedRoleIds, data.congregationId)
  auditDutyRights(
    { roles: diff, before: NO_HOLDER_KINDS, after: holders },
    { entityType: 'Item', entityId: assignment.id, congregationId: data.congregationId, actorId },
  )

  return assignment
}

/** A duties schedule of this event, by its id; refused for another event's, or a programme. */
async function namedDutiesSchedule(db: TransactionClient, eventId: number, scheduleId: number, congregationId: number) {
  const schedule = await db.schedule.findFirst({
    where: { id: scheduleId, eventId, kind: ScheduleKind.Duty, congregationId },
    select: { id: true },
  })
  if (schedule == null) throw new NotFoundError('Schedule', scheduleId)
  return schedule.id
}

export async function updateServicePartAssignment(
  db: TransactionClient,
  id: number,
  /** `holders`: whether it may go to a group or a text; left as it is without. */
  data: { name: string; allowedRoleIds: number[]; holders?: DutyHolderKinds },
  congregationId: number,
  actorId: number,
) {
  const assignment = await db.item.update({
    where: { id_congregationId: { id, congregationId } },
    data: { name: data.name },
  })

  const diff = await setServicePartAssignmentAllowedRoles(db, id, data.allowedRoleIds, congregationId)
  const before = data.holders && (await setDutyHolderKinds(db, id, data.holders, congregationId))
  auditDutyRights(
    { roles: diff, before: before ?? null, after: data.holders },
    { entityType: 'Item', entityId: id, congregationId, actorId },
  )

  return assignment
}

/** Removes a service, with the notices still waiting for it. */
export async function deleteServicePartAssignment(db: TransactionClient, id: number, congregationId: number) {
  await cancelPendingAssignmentNotices(db, congregationId, [id])
  return db.item.delete({ where: { id_congregationId: { id, congregationId } } })
}
