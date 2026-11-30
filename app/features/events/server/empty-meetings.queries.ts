import { planMeetingMoves } from '~/features/events/model/empty-meetings'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import { EventStatus } from '~/features/events/model/event-status.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { addDays, dayOf, startOfDay } from '~/shared/utils/calendar-day'

/**
 * An empty meeting the recurring-events job created ahead: origin « job », no part, no service, no attendance. Every
 * recurring template has some; they are the only events that move with it, or go with it. Not its author: deleting an
 * account clears the author of what it made, which must never turn into something a template may move or delete. Nor,
 * yet, `changedOnce`: an empty meeting linked at other hours than its repetition's still moves and goes like the others,
 * until the untouched-event test of spec §5.1a takes this one's place.
 */
export const EMPTY_MEETING = {
  origin: EventOrigin.Job,
  items: { none: {} },
  attendance: { is: null },
}

interface PlacingContext {
  congregationId: number
  timeZone: string
  now: Date
}

/**
 * Where the template's empty meetings ahead should be (see planMeetingMoves), against the days its other events of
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
      where: { templateId, congregationId, status: EventStatus.Draft, startDate: { gte: now }, ...EMPTY_MEETING },
      select: { id: true, startDate: true, endDate: true, allDay: true },
      orderBy: { startDate: 'asc' },
    }),
    // From a week back: a week whose meeting already happened earlier in it is not given a second one.
    db.event.findMany({
      where: {
        templateId,
        congregationId,
        startDate: { gte: startOfDay(addDays(dayOf(now, timeZone), -6), timeZone) },
        NOT: EMPTY_MEETING,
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

/** How many empty meetings ahead « Déplacer les N évènements à venir » would move or delete: 0 when all are in place. */
export async function countMeetingsToMove(db: TransactionClient, templateId: number, ctx: PlacingContext) {
  const plan = await planTemplateMeetingMoves(db, templateId, ctx)
  return plan ? plan.move.length + plan.remove.length : 0
}
