import { AttendanceKind, parseAttendanceKind } from '~/features/events/model/attendance-kind.type'
import { eventDatesOf } from '~/features/events/model/event-days'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import { hoursOn } from '~/features/events/model/kind-habit'
import { audienceRefusalMessage, newAudience, writeAudience } from '~/features/events/server/event-audience.server'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import {
  type CreationContext,
  refuseSecondOnDay,
  refuseWrongHours,
} from '~/features/events/server/programme-creation.server'
import * as m from '~/i18n/paraglide/messages'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import { ConflictError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf } from '~/shared/utils/calendar-day'

// The meetings the attendance page adds and removes, for those who correct attendance. Attendance and schedules are
// unrelated: a meeting added here takes no schedule and belongs to no repetition, and one is removed here only while it
// holds no schedule.

const counted = (attendanceKind: string | null | undefined) =>
  parseAttendanceKind(attendanceKind ?? '') !== AttendanceKind.None

/**
 * « Ajouter une réunion »: a meeting of a counted type on `day` (a local day, today or before, however far back), to
 * record its attendance. At the hours given, or those its type's repetition had on that weekday that day (hoursOn).
 * Made without a schedule (a programme can be created on its page later), outside any repetition, for the type's
 * audience, its origin « attendance ». A day the type already has a meeting on is refused, naming it
 * (ProgrammeExistsError), as « Créer un nouvel évènement » does.
 */
export async function addMeeting(
  db: TransactionClient,
  input: { templateId: number; day: string; startTime?: string; endTime?: string },
  ctx: CreationContext,
): Promise<{ id: number }> {
  // Held first, as every creation of the type does: a meeting created meanwhile on that day is seen.
  await lockTemplates(db, [input.templateId], ctx.congregationId)
  const template = await db.eventTemplate.findFirst({
    where: { id: input.templateId, congregationId: ctx.congregationId },
    select: { id: true, name: true, attendanceKind: true, wholeDays: true, durationDays: true },
  })
  if (!template) throw new NotFoundError('EventTemplate', input.templateId)
  if (!counted(template.attendanceKind)) {
    throw new ValidationError('templateId', m.attendance_add_error_not_counted())
  }
  if (input.day > dayOf(new Date(), ctx.timezone)) throw new ValidationError('day', m.attendance_add_error_future())

  const rules = await db.recurrenceRule.findMany({
    where: { eventKindId: template.id, congregationId: ctx.congregationId },
    select: { id: true, weekDay: true, startTime: true, endTime: true, validFrom: true, validUntil: true },
  })
  const usual = hoursOn(rules, input.day)
  const startTime = input.startTime ?? usual.startTime
  const endTime = input.endTime ?? usual.endTime
  if (!template.wholeDays) refuseWrongHours(startTime, endTime)
  const dates = eventDatesOf(
    { wholeDays: template.wholeDays, durationDays: template.durationDays, startTime, endTime },
    input.day,
    ctx.timezone,
  )
  await refuseSecondOnDay(db, template.id, input.day, ctx)

  const audience = await newAudience(db, undefined, template, ctx.congregationId)
  if ('refused' in audience) throw new ValidationError('audience', audienceRefusalMessage(audience.refused))
  const event = await db.event.create({
    data: {
      name: template.name,
      ...dates,
      templateId: template.id,
      createdById: ctx.actorId,
      origin: EventOrigin.Attendance,
      // Private from the start when its type is; who it is for is written next, in the same transaction.
      restricted: audience.audience.restricted,
      congregationId: ctx.congregationId,
    },
    select: { id: true },
  })
  await writeAudience(db, { eventId: event.id }, audience.audience, ctx.congregationId)
  await auditInTransaction(db, {
    action: AuditAction.EventCreated,
    congregationId: ctx.congregationId,
    actorId: ctx.actorId,
    entityType: 'Event',
    entityId: event.id,
    metadata: { templateId: template.id, day: input.day, origin: EventOrigin.Attendance },
  })
  return { id: event.id }
}

/**
 * « Supprimer la réunion »: deletes a meeting of a counted type with its counts, whoever created it, while it holds no
 * schedule; one that holds one is refused (its programme is deleted first, which keeps a meeting with counts). The
 * counts it had are recorded in the audit trail. False when there is no such event.
 */
export async function removeMeeting(db: TransactionClient, eventId: number, ctx: CreationContext): Promise<boolean> {
  // Held first: a count entered or a schedule created at the same moment waits, then finds it gone.
  const locked = await db.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "Event" WHERE "id" = ${eventId} AND "congregationId" = ${ctx.congregationId} FOR UPDATE`
  if (locked.length === 0) return false
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId: ctx.congregationId },
    select: {
      template: { select: { attendanceKind: true } },
      attendance: { select: { inPerson: true, online: true } },
      _count: { select: { schedules: true } },
    },
  })
  if (!event) return false
  if (!counted(event.template?.attendanceKind)) throw new ConflictError(m.attendance_remove_error_not_counted())
  if (event._count.schedules > 0) throw new ConflictError(m.attendance_remove_error_schedule())

  await db.event.delete({ where: { id_congregationId: { id: eventId, congregationId: ctx.congregationId } } })
  await auditInTransaction(db, {
    action: AuditAction.EventDeleted,
    congregationId: ctx.congregationId,
    actorId: ctx.actorId,
    entityType: 'Event',
    entityId: eventId,
    metadata: {
      from: 'attendance',
      inPerson: event.attendance?.inPerson ?? null,
      online: event.attendance?.online ?? null,
    },
  })
  return true
}
