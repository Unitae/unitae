import type { Prisma } from '~/database/generated/client'
import { AttendanceKind } from './attendance-kind.type'
import { ScheduleStatus } from './schedule.type'

// What a reader sees (spec D46, D64, §5.3). An event has no status: surfaces that show events list every event the
// reader may see by audience (seenBy, event-visibility.server.ts), whatever its schedules' state. Surfaces that show
// schedules show published ones only, and an event holding no schedule at all wherever they take its kind.

/**
 * An event a schedule surface shows: one with a published schedule, or one holding no schedule at all (D46). Spread it
 * into an event's where (it sets `OR`). Event surfaces do not take it.
 */
export const SHOWN_ON_SCHEDULES = {
  OR: [{ schedules: { some: { status: ScheduleStatus.Published } } }, { schedules: { none: {} } }],
} satisfies Prisma.EventWhereInput

/** A kind counted in attendance: midweek, weekend or counted apart. Spread it into a kind's where. */
export const COUNTED_KIND = { attendanceKind: { not: AttendanceKind.None } } satisfies Prisma.EventTemplateWhereInput

/**
 * A congregation meeting: an event whose kind is counted in attendance (user, 2026-11-30). An event without a kind never
 * is. Spread it into an event's where (it sets `template`).
 */
export const COUNTED_EVENT = { template: COUNTED_KIND } satisfies Prisma.EventWhereInput

/** A part or a duty members may see: its own schedule is published. Spread it into an item's where. */
export const VISIBLE_ITEM = { schedule: { status: ScheduleStatus.Published } } satisfies Prisma.ItemWhereInput

/** SHOWN_ON_SCHEDULES for an event already read, with its schedules' statuses. */
export function eventShowsSchedules(event: { schedules: { status: string }[] }): boolean {
  return event.schedules.length === 0 || event.schedules.some(schedule => schedule.status === ScheduleStatus.Published)
}
