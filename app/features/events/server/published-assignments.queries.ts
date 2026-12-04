import type { Prisma } from '~/database/generated/client'
import { assignmentLines } from '~/features/events/model/part-rooms'
import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import {
  ASSIGNMENT_SELECT,
  computeNotifyTargets,
  type NotifyTarget,
} from '~/features/events/server/release-notifications.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** The event of a notice, as it was when read. */
export interface NoticeEvent {
  id: number
  name: string
  startDate: Date
  allDay: boolean
  templateId: number | null
}

/** One assignment of an event's schedule, and whether that schedule is published. */
export interface EventAssignment {
  target: NotifyTarget
  event: NoticeEvent
  published: boolean
}

/** A schedule just published, whose people are to be told. */
export interface PublishedSchedule {
  event: NoticeEvent
  /** The repetition the event stands for. */
  ruleId: number | null
  targets: NotifyTarget[]
}

const EVENT = { id: true, name: true, startDate: true, allDay: true, templateId: true } satisfies Prisma.EventSelect
const SCHEDULE = {
  kind: true,
  status: true,
  items: { select: ASSIGNMENT_SELECT, orderBy: [{ order: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ScheduleSelect

/** Who a schedule's publication tells: as releasing it by hand does (computeNotifyTargets). */
const targetsOf = (schedule: Prisma.ScheduleGetPayload<{ select: typeof SCHEDULE }>): NotifyTarget[] => {
  const duty = schedule.kind === ScheduleKind.Duty
  return computeNotifyTargets(duty ? [] : assignmentLines(schedule.items), duty ? schedule.items : [])
}

/** One assignment of one person, whatever schedule it is read from. */
export const assignmentKey = (target: NotifyTarget): string =>
  `${target.entityId}:${target.memberId}:${target.role}:${target.room?.name ?? ''}`

/** Every assignment of these events, draft schedules' included, in the events' order. */
export async function assignmentsOfEvents(
  db: TransactionClient,
  eventIds: readonly number[],
  congregationId: number,
): Promise<EventAssignment[]> {
  if (eventIds.length === 0) return []
  const events = await db.event.findMany({
    where: { id: { in: [...eventIds] }, congregationId },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: { ...EVENT, schedules: { orderBy: [{ order: 'asc' }, { id: 'asc' }], select: SCHEDULE } },
  })
  return events.flatMap(({ schedules, ...event }) =>
    schedules.flatMap(schedule =>
      targetsOf(schedule).map(target => ({
        target,
        event,
        published: schedule.status === ScheduleStatus.Published,
      })),
    ),
  )
}

/** These schedules, with who their publication tells. */
export async function publishedSchedules(
  db: TransactionClient,
  scheduleIds: readonly number[],
  congregationId: number,
): Promise<PublishedSchedule[]> {
  const schedules = await db.schedule.findMany({
    where: { id: { in: [...scheduleIds] }, congregationId, status: ScheduleStatus.Published },
    orderBy: [{ event: { startDate: 'asc' } }, { id: 'asc' }],
    select: { ...SCHEDULE, event: { select: { ...EVENT, recurrenceRuleId: true } } },
  })
  return schedules.map(({ event: { recurrenceRuleId, ...event }, ...schedule }) => ({
    event,
    ruleId: recurrenceRuleId,
    targets: targetsOf(schedule),
  }))
}
