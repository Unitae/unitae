import { FOR_EVERYONE } from '~/features/events/model/audience'
import { type EventKindDays, eventDatesOf } from '~/features/events/model/event-days'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import { EventStatus } from '~/features/events/model/event-status.type'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import { type KindRecurrence, withinValidity } from '~/features/events/model/recurrence-rule'
import { planRecurringEvents } from '~/features/events/model/recurring-events'
import { audienceOf, giveAudience } from '~/features/events/server/event-audience.server'
import { giveKindSchedules, waitingKindIds } from '~/features/events/server/give-kind-schedules.server'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { type PublishedSchedule, publishedSchedules } from '~/features/events/server/published-assignments.queries'
import { type SyncedRule, syncKindRule } from '~/features/events/server/recurrence-rules.server'
import { giveRuleAnswers } from '~/features/events/server/rule-values.server'
import { UNTOUCHED_EVENT } from '~/features/events/server/untouched-event-filter'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf, startOfDay } from '~/shared/utils/calendar-day'

interface MeetingTemplate extends EventKindDays {
  id: number
  name: string
}

/**
 * Creates empty meetings of a template on the given local days: the kind's name, and its hours in the congregation's zone
 * or its whole days (D14), draft, no author, origin « job » — a meeting nobody has prepared yet. The job's `ruleId` links
 * each to its occurrence. Bare when made: the job gives them their kind's schedules (giveKindSchedules) in the same run.
 * An occurrence held is skipped, not failing the run (T11). Returns how many it made. Private or not is asked (D80).
 */
export async function createEmptyMeetings(
  db: TransactionClient,
  template: MeetingTemplate,
  days: string[],
  {
    congregationId,
    timeZone,
    ruleId,
    restricted,
  }: { congregationId: number; timeZone: string; ruleId?: number; restricted: boolean },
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
      // Private from the start: who it is for is written next (giveAudience), in the same transaction.
      restricted,
      ...(ruleId == null ? {} : { recurrenceRuleId: ruleId, occurrenceDay: day }),
      congregationId,
    })),
  })
  return count
}

/**
 * Keeps one recurring kind's events created ahead (see planRecurringEvents): its repetitions are first kept in step with
 * it while it holds one (syncKindRule), then each one in force gives its days — its weekday within its validity — and
 * its events their hours and name (the kind's when it has none), each linked to its occurrence. A day is taken by an
 * occurrence of the repetition, or by the day one of its events sits on (a meeting moved there), never by another
 * repetition's event. The kind's own weekday, hours and mark are never read (8a-3a): each repetition plans from its
 * own mark. The kind's row is locked first and read again after the lock, so this and an edit at the same moment cannot
 * create a day on a weekday that just changed. The kind's mark is still raised, the latest of its repetitions' unless
 * one was skipped, for the job before this one, which reads the later of the two (T9). Returns how many it created.
 */
async function extendTemplate(
  db: TransactionClient,
  templateId: number,
  { congregationId, timeZone, today }: { congregationId: number; timeZone: string; today: string },
): Promise<number> {
  const template = await lockedKind(db, templateId, congregationId)
  if (template == null) return 0
  const { rules, inForce, total } = await syncKindRule(db, template, { congregationId, timeZone, today })
  // None in force, or none readable (syncKindRule names them): nothing is planned.
  if (rules.length === 0) return 0
  // The kind's only repetition ever, with no mark yet, starts after the kind's last event; one among others after its
  // own (plan 7d-2d: one taking over from another would take its first weeks for left out on purpose).
  const single = total === 1
  let created = 0
  let kindMark = template.generatedUntil
  for (const rule of rules) {
    const plan = await planRule(db, template, rule, { congregationId, timeZone, today, single })
    const audience = (await audienceOf(db, { recurrenceRuleId: rule.id }, congregationId)) ?? FOR_EVERYONE
    const there = new Set((await occurrencesOn(db, rule.id, plan.days, congregationId)).map(event => event.id))
    const made = await createEmptyMeetings(
      db,
      { ...template, name: rule.name ?? template.name, startTime: rule.startTime, endTime: rule.endTime },
      plan.days,
      { congregationId, timeZone, ruleId: rule.id, restricted: audience.restricted },
    )
    created += made
    // The repetition's answers and audience reach the events it just made (D55); its in-form people come with their
    // schedules. One it found there keeps its own.
    if (made > 0) {
      const ids = (await occurrencesOn(db, rule.id, plan.days, congregationId)).map(event => event.id)
      const fresh = ids.filter(id => !there.has(id))
      await giveRuleAnswers(db, rule.id, ids, congregationId)
      await giveAudience(db, fresh, audience, congregationId)
    }
    if (plan.generatedUntil !== rule.generatedUntil) {
      await db.recurrenceRule.update({
        where: { id_congregationId: { id: rule.id, congregationId } },
        data: { generatedUntil: laterMark(rule.generatedUntil, plan.generatedUntil) },
      })
    }
    kindMark = laterMark(kindMark, plan.generatedUntil)
  }
  if (created > 0) {
    // In the transaction: the entry stands or falls with the events it counts. One per kind, however many repetitions.
    await auditInTransaction(db, {
      action: AuditAction.RecurringEventsCreated,
      congregationId,
      entityType: 'EventTemplate',
      entityId: templateId,
      metadata: { count: created },
    })
  }
  // Each mark only forward. Not past a repetition that was skipped: its days would be taken for left out on purpose.
  if (inForce === rules.length && kindMark !== template.generatedUntil) {
    await db.eventTemplate.update({
      where: { id_congregationId: { id: templateId, congregationId } },
      data: { generatedUntil: kindMark },
    })
  }
  return created
}

/** The events standing for a repetition on these days. */
function occurrencesOn(db: TransactionClient, ruleId: number, days: string[], congregationId: number) {
  return db.event.findMany({
    where: { recurrenceRuleId: ruleId, congregationId, occurrenceDay: { in: days } },
    select: { id: true },
  })
}

/**
 * The days one repetition still needs, within its validity, and its new mark. With the kind's only repetition ever, the later
 * of the two marks, and on a first run the kind's last event; with several, the repetition's own mark, and its own last
 * event. A day is taken by its occurrences and by the days its events actually sit on.
 */
async function planRule(
  db: TransactionClient,
  template: { id: number },
  rule: SyncedRule,
  ctx: { congregationId: number; timeZone: string; today: string; single: boolean },
) {
  const { congregationId, timeZone, today, single } = ctx
  // The repetition's own mark: the kind's is never read (8a-3a), the job before raising both since PR 7 (spec §7).
  const generatedUntil = rule.generatedUntil
  const lastEvent =
    generatedUntil == null
      ? await db.event.findFirst({
          where: single ? { templateId: template.id, congregationId } : { recurrenceRuleId: rule.id, congregationId },
          orderBy: { startDate: 'desc' },
          select: { startDate: true },
        })
      : null
  // Its events from today on, by occurrence or by the day they sit on: an occurrence whose event was moved keeps its
  // day, and the day it moved to is taken too.
  const own = await db.event.findMany({
    where: {
      recurrenceRuleId: rule.id,
      congregationId,
      OR: [{ occurrenceDay: { gte: today } }, { startDate: { gte: startOfDay(today, timeZone) } }],
    },
    select: { occurrenceDay: true, startDate: true },
  })
  const planned = planRecurringEvents({
    weekDay: rule.weekDay,
    generatedUntil,
    lastEventDay: lastEvent ? dayOf(lastEvent.startDate, timeZone) : null,
    today,
    existingDays: new Set(
      own.flatMap(event => [
        dayOf(event.startDate, timeZone),
        ...(event.occurrenceDay == null ? [] : [event.occurrenceDay]),
      ]),
    ),
  })
  // Only within the repetition's validity.
  return { ...planned, days: planned.days.filter(day => withinValidity(rule, day)) }
}

/** Locks a kind's row for the rest of the transaction, then reads what its repetition and its events follow. */
async function lockedKind(db: TransactionClient, templateId: number, congregationId: number) {
  await db.$queryRaw`SELECT "id" FROM "EventTemplate" WHERE "id" = ${templateId} AND "congregationId" = ${congregationId} FOR UPDATE`
  return db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    // Never its own weekday nor hours (8a-3a); its mark is kept in step for the job before, which still reads it.
    select: { id: true, name: true, wholeDays: true, durationDays: true, generatedUntil: true },
  })
}

/**
 * The kinds the job reads, in id order like a kind change locks them, so the two never wait on each other in a cycle:
 * every kind holding a repetition in force on `today` (the system kinds never do), and those a restore brings `also`
 * for their first one. A kind's own weekday is never read (8a-3a).
 */
async function recurringKindIds(
  db: TransactionClient,
  congregationId: number,
  today: string,
  also: readonly number[] = [],
): Promise<number[]> {
  const kinds = await db.eventTemplate.findMany({
    where: {
      congregationId,
      key: { notIn: [...SYSTEM_TEMPLATE_KEYS] },
      OR: [
        { rules: { some: { OR: [{ validUntil: null }, { validUntil: { gte: today } }] } } },
        ...(also.length > 0 ? [{ id: { in: [...also] } }] : []),
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  return kinds.map(kind => kind.id)
}

/**
 * Links the events of every recurring kind of a congregation to their occurrences (syncKindRule), creating no event:
 * run after a restore. A kind restored from an archive with no repetitions (2.33 or older) gets its first one from what
 * the archive said of it (`archived`), never its own columns. One it cannot read is skipped and named, as the job does.
 */
export async function syncRecurringKinds(
  db: TransactionClient,
  { congregationId, timeZone, now }: { congregationId: number; timeZone: string; now: Date },
  /** What an archive with no repetitions (2.33 or older) said of each restored kind's recurrence, by kind id. */
  archived?: ReadonlyMap<number, KindRecurrence>,
): Promise<void> {
  const today = dayOf(now, timeZone)
  const restored = [...(archived?.entries() ?? [])].filter(([, values]) => values.weekDay != null).map(([id]) => id)
  for (const id of await recurringKindIds(db, congregationId, today, restored)) {
    const kind = await lockedKind(db, id, congregationId)
    if (kind) await syncKindRule(db, kind, { congregationId, timeZone, today }, archived?.get(id))
  }
}

/** The later of two marks, either missing. */
function laterMark(a: string | null, b: string | null): string | null {
  if (a == null) return b
  if (b == null) return a
  return a > b ? a : b
}

interface ExtendContext {
  congregationId: number
  timeZone: string
  now: Date
  onPublished?: (published: PublishedSchedule[]) => void
}

/**
 * Creates the events every recurring kind of a congregation still needs, two months ahead: draft events with no author.
 * Then every meeting of the job still waiting for its kind's schedules, these and earlier ones, is given them as the
 * system when its kind has some (giveKindSchedules, D65, D71), for the people who prepare programmes to fill in. A
 * kind is recurring when it holds a repetition in force (the system kinds never do); its own weekday is never read
 * (8a-3a). Run daily by the
 * recurring-events job and once when a congregation is created. `onPublished` is told of the schedules published as
 * they were given (D68), for their people to be told in the same transaction.
 */
export async function extendRecurringEvents(
  db: TransactionClient,
  { congregationId, timeZone, now, onPublished }: ExtendContext,
): Promise<number> {
  const today = dayOf(now, timeZone)
  let created = 0
  const kindIds = await recurringKindIds(db, congregationId, today)
  // Every kind whose events this run writes, locked at once in id order as event creation and a kind change lock
  // theirs: those it extends, and those whose meetings wait for their schedules. A stopped kind taken after a recurring
  // one of a higher id could wait on a kind change in a cycle.
  const waiting = await waitingKindIds(db, { congregationId, timeZone, today })
  await lockTemplates(db, [...new Set([...kindIds, ...waiting])], congregationId)
  for (const id of kindIds) {
    created += await extendTemplate(db, id, { congregationId, timeZone, today })
  }
  // Every meeting of the job still waiting for them, those just made and those made before (D71), whatever its kind.
  const { published } = await giveKindSchedules(db, { congregationId, timeZone, today })
  if (published.length > 0) onPublished?.(await publishedSchedules(db, published, congregationId))
  return created
}

/**
 * When the congregation's time zone changes, the untouched events created ahead keep their local day but take their
 * repetition's hours in the new zone (their kind's for one no repetition holds) — they were created in the old one. Events someone prepared or changed on their own,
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
      // A repetition holds its own hours (plan 7d-2d): its events keep them, not their kind's.
      recurrenceRule: { select: { startTime: true, endTime: true } },
    },
  })
  for (const meeting of meetings) {
    if (!meeting.template) continue
    const day = dayOf(meeting.startDate, input.previousTimeZone)
    const terms = { ...meeting.template, ...meeting.recurrenceRule }
    // Asked again in the write, as every mover does: one a person changed meanwhile keeps its hours.
    await db.event.updateMany({
      where: { id: meeting.id, congregationId, ...UNTOUCHED_EVENT },
      data: eventDatesOf(terms, day, input.timeZone),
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
