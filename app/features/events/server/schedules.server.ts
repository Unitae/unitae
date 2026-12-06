import { EventStatus } from '~/features/events/model/event-status.type'
import {
  SCHEDULE_ORDER,
  ScheduleKind,
  ScheduleStatus,
  UNNAMED_SCHEDULE_KEY,
} from '~/features/events/model/schedule.type'
import { syncTemplateScheduleTemplates } from '~/features/events/server/schedule-templates.server'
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
 * catalogue's key when there is none. Syncs the template's schedule templates first, so it may create them, and locks
 * the template's row.
 */
async function scheduleTemplateFor(
  db: TransactionClient,
  templateId: number | null,
  kind: ScheduleKind,
  congregationId: number,
): Promise<{ scheduleTemplateId: number | null; name: string | null; key: string | null }> {
  if (templateId != null) {
    // A template the previous image created or filled has none yet: it gets them first.
    await syncTemplateScheduleTemplates(db, templateId, congregationId)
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

/** An item a restore left with no schedule: its event, and the kind of schedule it belongs to (the archive's part or duty). */
export type UnattachedItem = { itemId: number; eventId: number; kind: ScheduleKind }

/**
 * Gives the restored items their schedule: each event's programme (or duty schedule) of the item's kind, made when the
 * event has none. `items` lists what the restore left without one, so an item the app moved on from is never touched.
 * Idempotent, and it serves a demo's items written without a schedule too.
 *
 * An event has no status (D64), so its schedules' statuses come from the archive: `archived` maps each event to the
 * status its archive gave it (an older archive, without schedules, gave its schedules the event's). A released one's
 * schedules are published, the others' drafts. With `keepStatuses`, the statuses the restored schedules have stay (a
 * restored archive's own); only the schedules made here take the archived status.
 */
export async function attachEventItems(
  db: TransactionClient,
  items: readonly UnattachedItem[],
  congregationId: number,
  {
    keepStatuses = false,
    archived = new Map<number, string>(),
  }: { keepStatuses?: boolean; archived?: ReadonlyMap<number, string> } = {},
) {
  if (items.length === 0) return
  const eventIds = [...new Set(items.map(item => item.eventId))]
  const made: number[] = []
  for (const eventId of eventIds) {
    for (const kind of [ScheduleKind.Programme, ScheduleKind.Duty]) {
      const itemIds = items.filter(item => item.eventId === eventId && item.kind === kind).map(item => item.itemId)
      if (itemIds.length === 0) continue
      const existed = (await db.schedule.count({ where: { eventId, kind, congregationId } })) > 0
      const scheduleId = await eventScheduleId(db, eventId, kind, congregationId)
      if (!existed) made.push(scheduleId)
      await db.item.updateMany({
        where: { id: { in: itemIds }, congregationId, scheduleId: null },
        data: { scheduleId },
      })
    }
  }
  const released = eventIds.filter(eventId => archived.get(eventId) === EventStatus.Released)
  if (keepStatuses) {
    // The schedules made here take their event's archived status, as the restore gives its own.
    const madeReleased = await db.schedule.findMany({
      where: { id: { in: made }, eventId: { in: released }, congregationId },
      select: { id: true },
    })
    await db.schedule.updateMany({
      where: { id: { in: madeReleased.map(schedule => schedule.id) }, congregationId },
      data: { status: ScheduleStatus.Published },
    })
    return
  }
  // The archived status, in two writes rather than one per event.
  await db.schedule.updateMany({
    where: { eventId: { in: released }, congregationId, status: { not: ScheduleStatus.Published } },
    data: { status: ScheduleStatus.Published },
  })
  await db.schedule.updateMany({
    where: {
      eventId: { in: eventIds.filter(eventId => !released.includes(eventId)) },
      congregationId,
      status: { not: ScheduleStatus.Draft },
    },
    data: { status: ScheduleStatus.Draft },
  })
}

/** Deletes the events' schedules, and with them the items inside (Cascade). The events stay. */
export async function deleteEventSchedules(db: TransactionClient, eventIds: number[], congregationId: number) {
  if (eventIds.length === 0) return
  await db.schedule.deleteMany({ where: { eventId: { in: eventIds }, congregationId } })
}
