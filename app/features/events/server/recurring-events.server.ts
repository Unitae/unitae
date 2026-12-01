import { type EventKindDays, eventDatesOf } from '~/features/events/model/event-days'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import { EventStatus } from '~/features/events/model/event-status.type'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import { withinValidity } from '~/features/events/model/recurrence-rule'
import { planRecurringEvents } from '~/features/events/model/recurring-events'
import { UNTOUCHED_EVENT } from '~/features/events/server/empty-meetings.queries'
import { giveKindSchedules, waitingKindIds } from '~/features/events/server/give-kind-schedules.server'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { syncKindRule } from '~/features/events/server/recurrence-rules.server'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { dayOf, startOfDay } from '~/shared/utils/calendar-day'

const logger = createLogger('recurring-events')
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

interface MeetingTemplate extends EventKindDays {
  id: number
  name: string
}

/**
 * Creates empty meetings of a template on the given local days: the kind's name, and its hours in the congregation's zone
 * or its whole days (D14), draft, no author, origin « job » — a meeting nobody has prepared yet. Shared by the job, whose
 * `ruleId` links each to its occurrence (the name and hours stay the kind's, which its repetition mirrors), and by a
 * series that starts beyond the horizon, whose meetings the job links on its next run. Bare when made: the job gives
 * them their kind's schedules (giveKindSchedules), its own in the same run, a series' on its next. An occurrence
 * already held is skipped rather than failing the run (plan T11). Returns how many it created.
 */
export async function createEmptyMeetings(
  db: TransactionClient,
  template: MeetingTemplate,
  days: string[],
  { congregationId, timeZone, ruleId }: { congregationId: number; timeZone: string; ruleId?: number },
): Promise<number> {
  if (days.length === 0) return 0
  const { count } = await db.event.createMany({
    skipDuplicates: ruleId != null,
    data: days.map(day => ({
      name: template.name,
      templateId: template.id,
      // At its kind's hours, or over its days from its weekday (D14).
      ...eventDatesOf(template, day, timeZone),
      status: EventStatus.Draft,
      createdById: null,
      origin: EventOrigin.Job,
      ...(ruleId == null ? {} : { recurrenceRuleId: ruleId, occurrenceDay: day }),
      congregationId,
    })),
  })
  return count
}

/**
 * Keeps one recurring kind's events created ahead (see planRecurringEvents): the kind's repetition is first kept in step
 * with it (syncKindRule), then the repetition's weekday within its validity gives the days, each event linked to its
 * occurrence (its name and hours are still the kind's, which the repetition mirrors). The kind's row is locked first and
 * read again after the lock, so this and a series or an edit at the same moment cannot both create the same day, nor
 * create it on a weekday that just changed. While an older worker may still run (spec §7), this reads the later of the
 * kind's mark and the repetition's and raises both, so neither it nor the older worker, which reads only the kind's,
 * refills a day the other passed. Returns how many it created.
 */
async function extendTemplate(
  db: TransactionClient,
  templateId: number,
  { congregationId, timeZone, today }: { congregationId: number; timeZone: string; today: string },
): Promise<number> {
  const template = await lockedKind(db, templateId, congregationId)
  if (template == null) return 0
  if (template.weekDay == null) {
    // No longer recurring: its repetition ends, or goes if it never began.
    await syncKindRule(db, template, { congregationId, timeZone, today })
    return 0
  }
  // A template whose hours cannot be read (an old row, a hand edit) would fail every night and take the congregation's
  // other templates with it: it is skipped, and named.
  if (!(TIME.test(template.startTime) && TIME.test(template.endTime))) {
    logger.error('Recurring template skipped: its hours are not HH:MM', {
      congregationId,
      templateId,
      startTime: template.startTime,
      endTime: template.endTime,
    })
    return 0
  }

  const rule = await syncKindRule(db, template, { congregationId, timeZone, today })
  // None in force, or several (syncKindRule names the kind): nothing is planned.
  if (rule == null) return 0
  const generatedUntil = laterMark(template.generatedUntil, rule.generatedUntil)
  const lastEvent =
    generatedUntil == null
      ? await db.event.findFirst({
          where: { templateId, congregationId },
          orderBy: { startDate: 'desc' },
          select: { startDate: true },
        })
      : null
  const [upcoming, occurrences] = await Promise.all([
    db.event.findMany({
      where: { templateId, congregationId, startDate: { gte: startOfDay(today, timeZone) } },
      select: { startDate: true },
    }),
    // An occurrence whose event was moved on its own keeps its day: never a second event for it.
    db.event.findMany({
      where: { recurrenceRuleId: rule.id, congregationId, occurrenceDay: { gte: today } },
      select: { occurrenceDay: true },
    }),
  ])
  const planned = planRecurringEvents({
    weekDay: rule.weekDay,
    generatedUntil,
    lastEventDay: lastEvent ? dayOf(lastEvent.startDate, timeZone) : null,
    today,
    existingDays: new Set([
      ...upcoming.map(event => dayOf(event.startDate, timeZone)),
      ...occurrences.flatMap(event => (event.occurrenceDay == null ? [] : [event.occurrenceDay])),
    ]),
  })
  // Only within the repetition's validity.
  const plan = { ...planned, days: planned.days.filter(day => withinValidity(rule, day)) }

  const created = await createEmptyMeetings(db, template, plan.days, { congregationId, timeZone, ruleId: rule.id })
  if (created > 0) {
    // In the transaction: the entry stands or falls with the events it counts.
    await auditInTransaction(db, {
      action: AuditAction.RecurringEventsCreated,
      congregationId,
      entityType: 'EventTemplate',
      entityId: templateId,
      metadata: { count: created },
    })
  }
  // Both marks, each only forward.
  if (plan.generatedUntil !== template.generatedUntil) {
    await db.eventTemplate.update({
      where: { id_congregationId: { id: templateId, congregationId } },
      data: { generatedUntil: laterMark(template.generatedUntil, plan.generatedUntil) },
    })
  }
  if (plan.generatedUntil !== rule.generatedUntil) {
    await db.recurrenceRule.update({
      where: { id_congregationId: { id: rule.id, congregationId } },
      data: { generatedUntil: laterMark(rule.generatedUntil, plan.generatedUntil) },
    })
  }
  return created
}

/** Locks a kind's row for the rest of the transaction, then reads what its repetition and its events follow. */
async function lockedKind(db: TransactionClient, templateId: number, congregationId: number) {
  await db.$queryRaw`SELECT "id" FROM "EventTemplate" WHERE "id" = ${templateId} AND "congregationId" = ${congregationId} FOR UPDATE`
  return db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    select: {
      id: true,
      name: true,
      weekDay: true,
      startTime: true,
      endTime: true,
      wholeDays: true,
      durationDays: true,
      generatedUntil: true,
    },
  })
}

/**
 * The kinds the job reads, in id order like series creation locks them, so the two never wait on each other in a cycle:
 * every recurring kind (one with a weekday; the system kinds never are), and one that lost its weekday while a
 * repetition of it is still in force on `today`, so it ends.
 */
async function recurringKindIds(db: TransactionClient, congregationId: number, today: string): Promise<number[]> {
  const kinds = await db.eventTemplate.findMany({
    where: {
      congregationId,
      key: { notIn: [...SYSTEM_TEMPLATE_KEYS] },
      OR: [
        { weekDay: { not: null } },
        { rules: { some: { OR: [{ validUntil: null }, { validUntil: { gte: today } }] } } },
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  return kinds.map(kind => kind.id)
}

/**
 * Gives every recurring kind of a congregation its repetition and links its events to their occurrences
 * (syncKindRule), creating no event: run after a restore, while archives carry no repetition. A kind it cannot read is
 * skipped and named, as the job does.
 */
export async function syncRecurringKinds(
  db: TransactionClient,
  { congregationId, timeZone, now }: { congregationId: number; timeZone: string; now: Date },
): Promise<void> {
  const today = dayOf(now, timeZone)
  for (const id of await recurringKindIds(db, congregationId, today)) {
    const kind = await lockedKind(db, id, congregationId)
    if (kind) await syncKindRule(db, kind, { congregationId, timeZone, today })
  }
}

/** The later of two marks, either missing. */
function laterMark(a: string | null, b: string | null): string | null {
  if (a == null) return b
  if (b == null) return a
  return a > b ? a : b
}

/**
 * Creates the events every recurring kind of a congregation still needs, two months ahead: draft events with no author.
 * Then every meeting of the job still waiting for its kind's schedules, these and earlier ones, is given them as the
 * system when its kind has some (giveKindSchedules, D65, D71), for the people who prepare programmes to fill in. A
 * kind is recurring when it has a weekday; the system kinds never are. One that no longer has a weekday but still holds
 * a repetition in force is read too, so it ends. Run daily by the recurring-events job and once when a congregation is
 * created.
 */
export async function extendRecurringEvents(
  db: TransactionClient,
  { congregationId, timeZone, now }: { congregationId: number; timeZone: string; now: Date },
): Promise<number> {
  const today = dayOf(now, timeZone)
  let created = 0
  const kindIds = await recurringKindIds(db, congregationId, today)
  // Every kind whose events this run writes, locked at once in id order as series creation and a kind change lock
  // theirs: those it extends, and those whose meetings wait for their schedules. A stopped kind taken after a recurring
  // one of a higher id could wait on a kind change in a cycle.
  const waiting = await waitingKindIds(db, { congregationId, timeZone, today })
  await lockTemplates(db, [...new Set([...kindIds, ...waiting])], congregationId)
  for (const id of kindIds) {
    created += await extendTemplate(db, id, { congregationId, timeZone, today })
  }
  // Every meeting of the job still waiting for them, those just made and those made before (D71), whatever its kind.
  await giveKindSchedules(db, { congregationId, timeZone, today })
  return created
}

/**
 * When the congregation's time zone changes, the untouched events created ahead keep their local day but take their
 * template's hours in the new zone — they were created in the old one. Events someone prepared or changed on their own,
 * and meetings with counts, keep their hours. Every other event of whole days not yet over (under way too) keeps its own days, prepared or made
 * by hand (user, 2026-11-30): a day has no hours to keep, only its place in the calendar. Events with counts are left
 * as they are.
 */
export async function reanchorEmptyMeetings(
  db: TransactionClient,
  input: { congregationId: number; previousTimeZone: string; timeZone: string; now: Date },
): Promise<void> {
  const { congregationId } = input
  const meetings = await db.event.findMany({
    where: {
      congregationId,
      ...UNTOUCHED_EVENT,
      templateId: { not: null },
      startDate: { gte: input.now },
    },
    select: {
      id: true,
      startDate: true,
      template: { select: { startTime: true, endTime: true, wholeDays: true, durationDays: true } },
    },
  })
  for (const meeting of meetings) {
    if (!meeting.template) continue
    const day = dayOf(meeting.startDate, input.previousTimeZone)
    // Asked again in the write, as every mover does: one a person changed meanwhile keeps its hours.
    await db.event.updateMany({
      where: { id: meeting.id, congregationId, ...UNTOUCHED_EVENT },
      data: eventDatesOf(meeting.template, day, input.timeZone),
    })
  }
  // Every other event of whole days not yet over: its own first and last day (D59), in the new zone.
  const wholeDays = await db.event.findMany({
    where: {
      congregationId,
      allDay: true,
      attendance: { is: null },
      // Under way too: its days still ahead must stay its days.
      endDate: { gte: input.now },
      id: { notIn: meetings.map(meeting => meeting.id) },
    },
    select: { id: true, startDate: true, endDate: true },
  })
  for (const event of wholeDays) {
    const first = dayOf(event.startDate, input.previousTimeZone)
    const last = dayOf(event.endDate, input.previousTimeZone)
    await db.event.update({
      where: { id_congregationId: { id: event.id, congregationId } },
      data: eventDatesOf(WHOLE_DAYS, first, input.timeZone, last),
    })
  }
}

/** Whole days, whatever the kind: an event's own first and last. */
const WHOLE_DAYS = { wholeDays: true, durationDays: 1, startTime: '', endTime: '' }
