import { eventDatesOf } from '~/features/events/model/event-days'
import { UNTOUCHED_EVENT } from '~/features/events/server/untouched-event-filter'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf } from '~/shared/utils/calendar-day'
import { formatTimeForInput } from '~/shared/utils/event-time'

/**
 * When the congregation's time zone changes, the untouched events created ahead keep their local day but take their
 * repetition's hours in the new zone (their own local ones for one no repetition holds) — they were created in the old
 * one. Events someone prepared or changed on their own,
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
      endDate: true,
      template: { select: { wholeDays: true, durationDays: true } },
      // A repetition holds its own hours (plan 7d-2d): its events keep them. One no repetition holds keeps its own local
      // hours: its kind's are never read (8a-3a).
      recurrenceRule: { select: { startTime: true, endTime: true } },
    },
  })
  for (const meeting of meetings) {
    if (!meeting.template) continue
    const day = dayOf(meeting.startDate, input.previousTimeZone)
    const hours = meeting.recurrenceRule ?? {
      startTime: formatTimeForInput(meeting.startDate, input.previousTimeZone),
      endTime: formatTimeForInput(meeting.endDate, input.previousTimeZone),
    }
    const terms = { ...meeting.template, ...hours }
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
