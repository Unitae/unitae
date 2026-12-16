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

// Meetings added and removed to keep attendance whole, apart from their schedules: a meeting added here takes no
// schedule, and one is removed here only while it holds none. Its route checks who may (correcting attendance).

const counted = (attendanceKind: string | null | undefined) =>
  parseAttendanceKind(attendanceKind ?? '') !== AttendanceKind.None

// A type whose events last whole days has no hours: eventDatesOf reads none.
const WHOLE_DAY = { startTime: '', endTime: '' }

/**
 * The meeting's hours: those given, else those of its type's repetition on that weekday, in force that day or closest
 * to it (hoursOn). Asked for when the type has none on that weekday, and refused under their field when wrong.
 */
async function hoursOf(
  db: TransactionClient,
  templateId: number,
  input: { day: string; startTime?: string; endTime?: string },
  congregationId: number,
): Promise<{ startTime: string; endTime: string }> {
  const rules = await db.recurrenceRule.findMany({
    where: { eventKindId: templateId, congregationId },
    select: { id: true, weekDay: true, startTime: true, endTime: true, validFrom: true, validUntil: true },
  })
  const usual = hoursOn(rules, input.day)
  const startTime = input.startTime ?? usual?.startTime
  const endTime = input.endTime ?? usual?.endTime
  if (startTime == null || endTime == null) throw new ValidationError('startTime', m.attendance_add_error_hours())
  refuseWrongHours(startTime, endTime)
  return { startTime, endTime }
}

/**
 * "Add a meeting": a meeting of a counted type on `day` (a local day, today or before, however far back), to record its
 * attendance. At the hours given, else those of its type's repetition on that weekday, asked for when it has none
 * (hoursOf); a type lasting whole days takes none. Made without a schedule (a program can be created on its page
 * later), for the type's audience, with `origin = 'attendance'`. A day the type already has a meeting on is refused,
 * naming it (ProgrammeExistsError), as "Create a new event" does. It is made outside any repetition; the job may later
 * link it to the one whose exact hours it has, but never moves it, re-anchors it or gives it schedules: it is not the
 * job's.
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

  const hours = template.wholeDays ? WHOLE_DAY : await hoursOf(db, template.id, input, ctx.congregationId)
  const dates = eventDatesOf(
    { wholeDays: template.wholeDays, durationDays: template.durationDays, ...hours },
    input.day,
    ctx.timezone,
  )
  await refuseSecondOnDay(db, template.id, input.day, ctx)

  const audience = await newAudience(db, undefined, template, ctx.congregationId)
  // Never refused when none is asked for: the type's own audience. Kept for the type, and should that change.
  if ('refused' in audience) throw new ValidationError('audience', audienceRefusalMessage(audience.refused))
  const event = await db.event.create({
    data: {
      name: template.name,
      ...dates,
      templateId: template.id,
      createdById: ctx.actorId,
      origin: EventOrigin.Attendance,
      // Private from the start when its type's audience is (only a type counted apart can be); who it is for is
      // written next, in the same transaction.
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
 * "Remove this meeting": deletes a meeting of a counted type with its counts, whoever created it, while it holds no
 * schedule. One that holds one is refused: its program is deleted first (all its schedules go, and a meeting with
 * counts stays). The meeting and the counts it had are recorded in the audit trail. False when there is no such event.
 */
export async function removeMeeting(db: TransactionClient, eventId: number, ctx: CreationContext): Promise<boolean> {
  // Held first: a first count or a schedule created at the same moment waits, then finds it gone.
  const locked = await db.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "Event" WHERE "id" = ${eventId} AND "congregationId" = ${ctx.congregationId} FOR UPDATE`
  if (locked.length === 0) return false
  // Its counts too: a count changed meanwhile only updates their row, which locking the event does not hold back. Read
  // after it, so the audit records what is deleted.
  await db.$queryRaw`
    SELECT "id" FROM "Attendance" WHERE "eventId" = ${eventId} AND "congregationId" = ${ctx.congregationId} FOR UPDATE`
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId: ctx.congregationId },
    select: {
      startDate: true,
      templateId: true,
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
      // Which meeting it was: the event is gone.
      templateId: event.templateId,
      day: dayOf(event.startDate, ctx.timezone),
      inPerson: event.attendance?.inPerson ?? null,
      online: event.attendance?.online ?? null,
    },
  })
  return true
}
