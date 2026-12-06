import { EventStatus } from '~/features/events/model/event-status.type'
import {
  SCHEDULE_ORDER,
  ScheduleKind,
  ScheduleStatus,
  UNNAMED_SCHEDULE_KEY,
} from '~/features/events/model/schedule.type'
import { NotFoundError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// An event's schedules. An event has one programme at most (a unique index, D9) and one duty schedule at most: every
// writer goes through eventScheduleId, and adding one (addSchedule) only adds a kind the event lacks. A schedule keeps
// the template it was made from, even when the event moves to another kind (« Changer le type », D40). Every schedule
// starts as a draft, to be published on its own (author rule, 2026-12-06), except one the repetition job fills entirely
// from the repetition (D68), published as it is filled (rule-values). An event has no status of its own (D64).
//
// Locks: a template's row before an event's, the order of every path that creates or moves events of a template.

/**
 * The schedule template, name and key a schedule of this kind takes from the event's template: none and the
 * catalogue's key when there is none.
 */
async function scheduleTemplateFor(
  db: TransactionClient,
  templateId: number | null,
  kind: ScheduleKind,
  congregationId: number,
): Promise<{ scheduleTemplateId: number | null; name: string | null; key: string | null }> {
  if (templateId != null) {
    const link = await db.eventKindScheduleTemplate.findFirst({
      where: { eventKindId: templateId, congregationId, scheduleTemplate: { kind } },
      orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
      select: { scheduleTemplate: { select: { id: true, name: true, key: true } } },
    })
    if (link) {
      const { id, name, key } = link.scheduleTemplate
      return { scheduleTemplateId: id, name, key }
    }
  }
  return { scheduleTemplateId: null, name: null, key: UNNAMED_SCHEDULE_KEY[kind] }
}

/**
 * The event's schedule of that kind, made on the spot when it has none: from its template's schedule template of that
 * kind when there is one. It starts as a draft (author rule, 2026-12-06). Every item an event is given goes into it. An
 * action bringing several kinds at once goes through eventSchedulesOf, never this in a loop.
 */
export async function eventScheduleId(
  db: TransactionClient,
  eventId: number,
  kind: ScheduleKind,
  congregationId: number,
): Promise<number> {
  const existing = await findEventSchedule(db, eventId, kind, congregationId)
  if (existing) return existing

  const before = await db.event.findFirst({ where: { id: eventId, congregationId }, select: { templateId: true } })
  if (!before) throw new NotFoundError('Event', eventId)
  // The template first (its row is locked), then the event's.
  let madeFrom = await scheduleTemplateFor(db, before.templateId, kind, congregationId)

  // Two writers giving the event its first item of a kind at the same moment would each make a schedule: inside the
  // caller's transaction, the event's row is locked, then looked at again, so the second one takes the first one's.
  await db.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} AND "congregationId" = ${congregationId} FOR UPDATE`
  const madeMeanwhile = await findEventSchedule(db, eventId, kind, congregationId)
  if (madeMeanwhile) return madeMeanwhile

  const event = await db.event.findFirst({
    where: { id: eventId, congregationId },
    select: { templateId: true },
  })
  if (!event) throw new NotFoundError('Event', eventId)
  // Moved to another kind meanwhile: made from that kind's.
  if (event.templateId !== before.templateId) {
    madeFrom = await scheduleTemplateFor(db, event.templateId, kind, congregationId)
  }
  const created = await db.schedule.create({
    data: {
      eventId,
      kind,
      order: SCHEDULE_ORDER[kind],
      status: ScheduleStatus.Draft,
      ...madeFrom,
      congregationId,
    },
  })
  return created.id
}

/**
 * The event's schedule made from this schedule template, made on the spot when it has none: for a kind using several
 * duties templates, a meeting gets one schedule per template (user, 2026-11-27). `adopt`: before making one, take a
 * schedule of its sort the event holds from none of these templates (one added by hand while its kind used none, or
 * from a template its kind no longer uses), as eventScheduleId took the event's schedule of the sort. Its status follows
 * as a draft, as eventScheduleId's; the event's row is locked before it is made, so two writers make it once.
 */
export async function eventScheduleOfTemplate(
  db: TransactionClient,
  eventId: number,
  scheduleTemplateId: number,
  congregationId: number,
  { adopt }: { adopt?: readonly number[] } = {},
): Promise<number> {
  const find = async () =>
    (await db.schedule.findFirst({ where: { eventId, scheduleTemplateId, congregationId }, select: { id: true } })) ??
    (adopt == null
      ? null
      : await db.schedule.findFirst({
          where: {
            eventId,
            congregationId,
            kind: ScheduleKind.Duty,
            OR: [{ scheduleTemplateId: null }, { scheduleTemplateId: { notIn: [...adopt] } }],
          },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
          select: { id: true },
        }))
  const existing = await find()
  if (existing) return existing.id
  const template = await db.scheduleTemplate.findFirst({
    where: { id: scheduleTemplateId, congregationId },
    select: { kind: true, name: true, key: true },
  })
  if (!template) throw new NotFoundError('ScheduleTemplate', scheduleTemplateId)
  await db.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} AND "congregationId" = ${congregationId} FOR UPDATE`
  const madeMeanwhile = await find()
  if (madeMeanwhile) return madeMeanwhile.id
  const event = await db.event.findFirst({ where: { id: eventId, congregationId }, select: { id: true } })
  if (!event) throw new NotFoundError('Event', eventId)
  const kind = template.kind as ScheduleKind
  const created = await db.schedule.create({
    data: {
      eventId,
      kind,
      order: SCHEDULE_ORDER[kind],
      status: ScheduleStatus.Draft,
      scheduleTemplateId,
      name: template.name,
      key: template.key,
      congregationId,
    },
  })
  return created.id
}

async function findEventSchedule(
  db: TransactionClient,
  eventId: number,
  kind: ScheduleKind,
  congregationId: number,
): Promise<number | null> {
  const schedule = await db.schedule.findFirst({
    where: { eventId, kind, congregationId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  return schedule?.id ?? null
}

/**
 * The event's schedules of these kinds, made where missing, for one action that brings several (giving a programme):
 * each starts as a draft. The schedules it already holds come back as they are. Kinds not asked for are null.
 */
export async function eventSchedulesOf(
  db: TransactionClient,
  eventId: number,
  kinds: readonly ScheduleKind[],
  congregationId: number,
): Promise<Record<ScheduleKind, number | null>> {
  const ids: Record<ScheduleKind, number | null> = { programme: null, duty: null }
  for (const kind of kinds) ids[kind] = await eventScheduleId(db, eventId, kind, congregationId)
  return ids
}

/**
 * The schedule a restored item goes into when its archive gave none of its event's kind: the event's own of that kind,
 * made on the spot (eventScheduleId) at the item's insert, never a null. An event has no status (D64): a schedule made
 * here takes the status its archive gave the event (`archivedStatus`): published when released, a draft otherwise. The
 * schedules the archive carried keep theirs.
 */
export async function restoredScheduleOf(
  db: TransactionClient,
  eventId: number,
  kind: ScheduleKind,
  congregationId: number,
  archivedStatus: string | undefined,
): Promise<number> {
  const had = (await db.schedule.count({ where: { eventId, kind, congregationId } })) > 0
  const scheduleId = await eventScheduleId(db, eventId, kind, congregationId)
  if (!had && archivedStatus === EventStatus.Released) {
    await db.schedule.update({
      where: { id_congregationId: { id: scheduleId, congregationId } },
      data: { status: ScheduleStatus.Published },
    })
  }
  return scheduleId
}

/** Deletes the events' schedules, and with them the items inside (Cascade). The events stay. */
export async function deleteEventSchedules(db: TransactionClient, eventIds: number[], congregationId: number) {
  if (eventIds.length === 0) return
  await db.schedule.deleteMany({ where: { eventId: { in: eventIds }, congregationId } })
}
