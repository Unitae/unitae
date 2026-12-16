import type { AddableKind } from '~/features/events/model/attendance-adding'
import { type AttendanceKind, parseAttendanceKind } from '~/features/events/model/attendance-kind.type'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import { COUNTED_EVENT, COUNTED_KIND } from '~/features/events/model/visibility'
import { NO_ACCOUNT, seenBy } from '~/features/events/server/event-visibility.server'
import { toServiceYear } from '~/features/publishers'
import type { TransactionClient } from '~/shared/infra/db.server'
import { addDays, dayOf, endOfDay, mondayOf, startOfDay } from '~/shared/utils/calendar-day'
import { resolveAccountName } from '~/shared/utils/format-person-name'

// Reads of meeting attendance. Writes live in attendance.aggregate.ts.

export interface AttendanceMeetingRow {
  eventId: number
  name: string
  startDate: Date
  /** The meeting's local start day, `YYYY-MM-DD`. */
  day: string
  kind: AttendanceKind
  templateId: number | null
  inPerson: number | null
  inPersonAt: Date | null
  /** « Prénom NOM » of who entered or last changed it; null when empty or that account is gone. */
  inPersonBy: string | null
  /** The account that entered it: a recorder may change only their own. */
  inPersonById: number | null
  online: number | null
  onlineAt: Date | null
  onlineBy: string | null
  onlineById: number | null
  /** It holds a schedule: removing it from the attendance page waits until its program is deleted. */
  hasSchedules: boolean
}

// An account linked to a record keeps no name of its own: the record holds it (resolveAccountName).
const PERSON = { firstname: true, lastname: true, member: { select: { firstname: true, lastname: true } } } as const

const SELECT = {
  id: true,
  name: true,
  startDate: true,
  templateId: true,
  template: { select: { attendanceKind: true } },
  attendance: {
    select: {
      inPerson: true,
      inPersonAt: true,
      inPersonBy: { select: PERSON },
      inPersonById: true,
      online: true,
      onlineAt: true,
      onlineBy: { select: PERSON },
      onlineById: true,
    },
  },
  // biome-ignore lint/style/useNamingConvention: Prisma aggregate field
  _count: { select: { schedules: true } },
} as const

type Person = {
  firstname: string | null
  lastname: string | null
  member: { firstname: string | null; lastname: string | null } | null
} | null
type EventRow = {
  id: number
  name: string
  startDate: Date
  templateId: number | null
  template: { attendanceKind: string } | null
  attendance: {
    inPerson: number | null
    inPersonAt: Date | null
    inPersonBy: Person
    inPersonById: number | null
    online: number | null
    onlineAt: Date | null
    onlineBy: Person
    onlineById: number | null
  } | null
  _count?: { schedules: number }
}

function nameOf(person: Person): string | null {
  if (person == null) return null
  const { firstname, lastname } = resolveAccountName(person)
  const name = [firstname, lastname].filter(Boolean).join(' ')
  return name === '' ? null : name
}

function toRow(event: EventRow, timeZone: string): AttendanceMeetingRow {
  const attendance = event.attendance
  return {
    eventId: event.id,
    name: event.name,
    startDate: event.startDate,
    day: dayOf(event.startDate, timeZone),
    kind: parseAttendanceKind(event.template?.attendanceKind ?? 'none'),
    templateId: event.templateId,
    inPerson: attendance?.inPerson ?? null,
    inPersonAt: attendance?.inPersonAt ?? null,
    inPersonBy: nameOf(attendance?.inPersonBy ?? null),
    inPersonById: attendance?.inPersonById ?? null,
    online: attendance?.online ?? null,
    onlineAt: attendance?.onlineAt ?? null,
    onlineBy: nameOf(attendance?.onlineBy ?? null),
    onlineById: attendance?.onlineById ?? null,
    hasSchedules: (event._count?.schedules ?? 0) > 0,
  }
}

/** Every counted meeting of a service year (September to August, local time), the most recent first. */
export async function listServiceYearAttendance(
  db: TransactionClient,
  { congregationId, serviceYear, timeZone }: { congregationId: number; serviceYear: number; timeZone: string },
): Promise<AttendanceMeetingRow[]> {
  const events = await db.event.findMany({
    where: {
      congregationId,
      ...COUNTED_EVENT,
      startDate: {
        gte: startOfDay(`${serviceYear}-09-01`, timeZone),
        lte: endOfDay(`${serviceYear + 1}-08-31`, timeZone),
      },
    },
    select: SELECT,
    orderBy: { startDate: 'desc' },
  })
  return events.map(event => toRow(event, timeZone))
}

/**
 * The counted meetings that have started today and whose entry window is still open — the ones the people who count
 * are entering right now. Any programme status: a meeting whose programme is a draft still takes place.
 */
export async function listMeetingsUnderWay(
  db: TransactionClient,
  { congregationId, timeZone, now }: { congregationId: number; timeZone: string; now: Date },
): Promise<AttendanceMeetingRow[]> {
  const events = await db.event.findMany({
    where: {
      congregationId,
      ...COUNTED_EVENT,
      startDate: { gte: startOfDay(dayOf(now, timeZone), timeZone), lte: now },
    },
    select: SELECT,
    orderBy: { startDate: 'asc' },
  })
  return events.map(event => toRow(event, timeZone))
}

/** The first counted meeting still to start: when the entry opens next. */
export function nextCountedMeeting(
  db: TransactionClient,
  { congregationId, now }: { congregationId: number; now: Date },
) {
  return db.event.findFirst({
    where: { congregationId, ...COUNTED_EVENT, startDate: { gt: now } },
    orderBy: { startDate: 'asc' },
    select: { name: true, startDate: true },
  })
}

/**
 * Whether a meeting has a count: deleting it then removes only its programme. The same rule as deleteEvent — a row
 * whose two counts were cleared keeps nothing.
 */
export async function eventHasAttendance(db: TransactionClient, eventId: number, congregationId: number) {
  const row = await db.attendance.findFirst({
    where: { eventId, congregationId, OR: [{ inPerson: { not: null } }, { online: { not: null } }] },
    select: { id: true },
  })
  return row != null
}

/** Whether any template counts its attendance: without one, the attendance page has nothing to show yet. */
export async function countsAnyMeeting(db: TransactionClient, congregationId: number) {
  const template = await db.eventTemplate.findFirst({
    where: { congregationId, ...COUNTED_KIND },
    select: { id: true },
  })
  return template != null
}

/** One meeting of last week as the programme's attendance line shows it: its total only once both counts are in. */
export interface LastWeekMeeting {
  /** Which template it is: a programme document shows the meetings of its own templates only. */
  templateId: number | null
  /** Local day, `YYYY-MM-DD`. */
  day: string
  total: number | null
}

/**
 * The counted meetings of last week (Monday to Sunday, local time), for the line « Assistance la semaine passée » on
 * the programme: the total only, and only for a complete meeting — a half-entered one reads « — ». Read by everyone,
 * printed: the meetings for everyone only, unlike the attendance pages, which hide nothing.
 */
export async function listLastWeekAttendance(
  db: TransactionClient,
  { congregationId, timeZone, now }: { congregationId: number; timeZone: string; now: Date },
): Promise<LastWeekMeeting[]> {
  const thisMonday = mondayOf(dayOf(now, timeZone))
  const events = await db.event.findMany({
    where: {
      congregationId,
      ...COUNTED_EVENT,
      ...seenBy(NO_ACCOUNT),
      startDate: { gte: startOfDay(addDays(thisMonday, -7), timeZone), lt: startOfDay(thisMonday, timeZone) },
    },
    select: SELECT,
    orderBy: { startDate: 'asc' },
  })
  return events.map(event => {
    const row = toRow(event, timeZone)
    const total = row.inPerson != null && row.online != null ? row.inPerson + row.online : null
    return { templateId: row.templateId, day: row.day, total }
  })
}

const serviceYearOf = (day: string) => toServiceYear(Number(day.slice(5, 7)) - 1, Number(day.slice(0, 4)))

/**
 * The service years attendance can be exported for: from the one of the first counted meeting held to the current
 * one, newest first — the current year alone before any meeting is held.
 */
export async function listAttendanceServiceYears(
  db: TransactionClient,
  { congregationId, timeZone, now }: { congregationId: number; timeZone: string; now: Date },
): Promise<number[]> {
  const current = serviceYearOf(dayOf(now, timeZone))
  const first = await db.event.findFirst({
    where: { congregationId, ...COUNTED_EVENT, startDate: { lte: now } },
    orderBy: { startDate: 'asc' },
    select: { startDate: true },
  })
  const oldest = first ? serviceYearOf(dayOf(first.startDate, timeZone)) : current
  return Array.from({ length: current - oldest + 1 }, (_, index) => current - index)
}

/**
 * The types a meeting can be added of from the attendance page: those counted, never a system type, with their
 * repetitions for the hours.
 */
export async function listAddableKinds(db: TransactionClient, congregationId: number): Promise<AddableKind[]> {
  const kinds = await db.eventTemplate.findMany({
    where: { congregationId, ...COUNTED_KIND, key: { notIn: [...SYSTEM_TEMPLATE_KEYS] } },
    select: {
      id: true,
      name: true,
      attendanceKind: true,
      wholeDays: true,
      rules: {
        select: { id: true, weekDay: true, startTime: true, endTime: true, validFrom: true, validUntil: true },
        orderBy: { id: 'asc' },
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  })
  return kinds.map(({ rules, attendanceKind, ...kind }) => ({
    ...kind,
    attendanceKind: parseAttendanceKind(attendanceKind),
    rules,
  }))
}
