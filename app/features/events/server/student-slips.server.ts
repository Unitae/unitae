import { AttendanceKind } from '~/features/events/model/attendance-kind.type'
import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import { type SlipPart, slipsOf } from '~/features/events/model/student-slip'
import { listEventPartRooms } from '~/features/events/server/event-part-rooms.queries'
import { getEventProgramme } from '~/features/events/server/event-programme.queries'
import { type EventViewer, seenBy } from '~/features/events/server/event-visibility.server'
import { scheduleRightsFor } from '~/features/events/server/schedule-rights.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { Permission } from '~/shared/types/permission'

/** Meetings printed in one PDF at most: more than a year of them. */
export const SLIP_MEETINGS_MAX = 60

/** A meeting with slips to print: what a slip reads of it, and its slips in the programme's order. */
export interface MeetingSlips {
  startDate: Date
  /** Every part, which the slips are numbered among: a slip's id is one of theirs. */
  eventParts: SlipPart[]
  slips: SlipPart[]
}

/**
 * The S-89 slips of the events given, soonest first: those their pages offer one by one. An event that is not the
 * reader's to see, not a published midweek programme, or whose parts they may not fill is left out; so is a meeting
 * with no slip. `too-many` past SLIP_MEETINGS_MAX, rather than a PDF missing some.
 */
export async function listStudentSlips(
  db: TransactionClient,
  {
    can,
    userId,
    congregationId,
    viewer,
    eventIds,
  }: {
    can: (permission: Permission) => boolean
    userId: number
    congregationId: number
    viewer: EventViewer
    eventIds: readonly number[]
  },
): Promise<MeetingSlips[] | 'too-many'> {
  const events = await db.event.findMany({
    where: {
      id: { in: [...eventIds] },
      congregationId,
      template: { attendanceKind: AttendanceKind.Midweek },
      schedules: { some: { kind: ScheduleKind.Programme, status: ScheduleStatus.Published } },
      ...seenBy(viewer),
    },
    select: { id: true, templateId: true },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  })
  const { rightsOf } = await scheduleRightsFor(db, can, userId, events, congregationId)
  const fillable = events.filter(event => rightsOf.get(event.id)?.canAssignParts === true)
  if (fillable.length > SLIP_MEETINGS_MAX) return 'too-many'

  const meetings: MeetingSlips[] = []
  // One query at a time: the transaction client runs one query at a time.
  for (const { id } of fillable) {
    const event = await getEventProgramme(db, id, congregationId)
    if (event == null) continue
    const slips = slipsOf<SlipPart>(event, await listEventPartRooms(db, id, congregationId)).map(({ part }) => part)
    if (slips.length > 0) meetings.push({ startDate: event.startDate, eventParts: event.eventParts, slips })
  }
  return meetings
}
