import type { Prisma } from '~/database/generated/client'
import { planMeetingMoves } from '~/features/events/model/empty-meetings'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import { EventStatus } from '~/features/events/model/event-status.type'
import type { UntouchedState } from '~/features/events/model/untouched-event'
import type { TransactionClient } from '~/shared/infra/db.server'
import { addDays, dayOf, startOfDay } from '~/shared/utils/calendar-day'

/**
 * An untouched event (spec §5.1a): created by the recurring-events job (origin « job »), with no attendance, not
 * changed on its own (D21), and nothing it holds changed by a person — the database keeps that mark, contentChangedAt
 * (plan T13), from the untouched_events migration on, which marked every event then holding something. They are the
 * only events that move with their kind, or go with it. Not its author: deleting an account clears the author of what it
 * made, which must never turn into something a kind may move or delete. isUntouched is the same test for an event
 * already read.
 */
export const UNTOUCHED_EVENT = {
  origin: EventOrigin.Job,
  attendance: { is: null },
  changedOnce: false,
  contentChangedAt: null,
  // Every field isUntouched reads, each an Event column: a typo, a column gone or a field added to one alone fails
  // typecheck. Their values are tied by untouched-event-filter.integration.test.ts.
} satisfies Required<Pick<Prisma.EventWhereInput, keyof UntouchedState>>

interface PlacingContext {
  congregationId: number
  timeZone: string
  now: Date
}

/**
 * Where the template's untouched events ahead should be (see planMeetingMoves), against the days its other events of
 * this week onwards already hold. Null for a template that is not there or has no day.
 */
export async function planTemplateMeetingMoves(
  db: TransactionClient,
  templateId: number,
  { congregationId, timeZone, now }: PlacingContext,
) {
  const template = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    select: { weekDay: true, startTime: true, endTime: true, wholeDays: true, durationDays: true },
  })
  if (template?.weekDay == null) return null
  const [meetings, others] = await Promise.all([
    db.event.findMany({
      // A meeting a repetition holds sits where its repetition says (plan 7d-2d): only the kind's others follow its day.
      where: {
        templateId,
        congregationId,
        status: EventStatus.Draft,
        startDate: { gte: now },
        recurrenceRuleId: null,
        ...UNTOUCHED_EVENT,
      },
      select: { id: true, startDate: true, endDate: true, allDay: true },
      orderBy: { startDate: 'asc' },
    }),
    // From a week back: a week whose meeting already happened earlier in it is not given a second one.
    db.event.findMany({
      where: {
        templateId,
        congregationId,
        startDate: { gte: startOfDay(addDays(dayOf(now, timeZone), -6), timeZone) },
        NOT: UNTOUCHED_EVENT,
      },
      select: { startDate: true },
    }),
  ])
  return planMeetingMoves({
    meetings,
    taken: others.map(event => dayOf(event.startDate, timeZone)),
    weekDay: template.weekDay,
    startTime: template.startTime,
    endTime: template.endTime,
    wholeDays: template.wholeDays,
    durationDays: template.durationDays,
    timeZone,
    now,
  })
}

/**
 * How many untouched events ahead « Déplacer les N évènements à venir » would move or delete: 0 when all are in place.
 */
export async function countMeetingsToMove(db: TransactionClient, templateId: number, ctx: PlacingContext) {
  const plan = await planTemplateMeetingMoves(db, templateId, ctx)
  return plan ? plan.move.length + plan.remove.length : 0
}
