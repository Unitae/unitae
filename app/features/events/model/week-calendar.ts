import { addDays, dayOf, isCalendarDay, mondayOf } from '~/shared/utils/calendar-day'
import { formatTimeForInput, parseTimeString } from '~/shared/utils/event-time'

const DAY_MINUTES = 24 * 60
/** The hours the grid always shows (TourB-Calendrier), widened to the week's events. */
const FIRST_HOUR = 8
const LAST_HOUR = 22
/** The shortest a block is drawn: a briefer event still takes this much room beside the others. */
export const SHORTEST_BLOCK_MINUTES = 30

/** The week the calendar shows, by its Monday: the week of the day asked for (`?week=`), or the week under way. */
export function calendarWeek(asked: string | null, today: string): string {
  return mondayOf(isCalendarDay(asked) ? asked : today)
}

/**
 * What a block says of its schedules, from the reader's own row (D64, §6.1): dashed while a schedule they see is a
 * draft, or while the event itself, holding none, awaits publishing; grey while they see none. A schedule hidden from
 * them changes neither, so the calendar never tells that a draft exists.
 */
export interface CalendarMarks {
  draft: boolean
  noSchedule: boolean
}

export function marksOf(row: { schedules: readonly { published: boolean }[]; unpublished: boolean }): CalendarMarks {
  return {
    draft: row.unpublished || row.schedules.some(schedule => !schedule.published),
    noSchedule: row.schedules.length === 0,
  }
}

interface CalendarRow {
  id: number
  name: string
  kind: { id: number } | null
  startDate: Date | string
  endDate: Date | string
  /** Whole days (D14): in the band, never in the hours. */
  allDay: boolean
  schedules: readonly { published: boolean }[]
  unpublished: boolean
}

/**
 * The events a block stands for: one, or several for groups merged (§6.1), each with its groups. Alone, an event names
 * no group: nothing marks an event that is not for everyone (D81).
 */
export type Together<T> = { row: T; groups: readonly string[] }[]

/** An event of whole days in the band: the week's columns it covers, and the lane it sits on. */
export interface BandBlock<T> {
  /** The first of the events it stands for. */
  row: T
  together: Together<T>
  /** Its first column in the week, 0 for Monday. */
  column: number
  span: number
  lane: number
  /** It began before Monday. */
  continued: boolean
  /** It goes on after Sunday. */
  goesOn: boolean
  marks: CalendarMarks
}

/** An event of hours in its day: from and to, in minutes after midnight, and its place among those overlapping it. */
export interface TimedBlock<T> {
  /** The first of the events it stands for. */
  row: T
  together: Together<T>
  start: number
  /** Midnight at the latest: an event going past it is drawn to the end of its day. */
  end: number
  column: number
  /** How many columns its overlapping events share. */
  columns: number
  marks: CalendarMarks
}

export interface WeekCalendar<T> {
  /** Monday to Sunday, `YYYY-MM-DD`. */
  days: string[]
  band: BandBlock<T>[]
  /** How many lanes the band needs, 0 without an event of whole days. */
  lanes: number
  /** Each day's events of hours, soonest first. */
  timed: TimedBlock<T>[][]
  /** The hours the grid shows: 8 to 22, widened to the earliest start and the latest end of the week. */
  hours: { from: number; to: number }
  /** The events it draws, those merged included: the legend and « no event this week » read these. */
  drawn: T[]
}

/** Minutes after midnight on the congregation's clock. */
function minutesOf(date: Date | string, timeZone: string): number {
  const { hour, minute } = parseTimeString(formatTimeForInput(date, timeZone))
  return (hour % 24) * 60 + minute
}

/** What events for groups must share to make one block: their type, name, start and end. */
function mergeKey(row: Pick<CalendarRow, 'kind' | 'name' | 'startDate' | 'endDate'>): string {
  return [row.kind?.id, row.name, new Date(row.startDate).getTime(), new Date(row.endDate).getTime()].join('|')
}

/**
 * The groups of the events that merge into one block, and of no other: the page is sent only the groups it names, so
 * an event for groups shown alone tells no reader whom it is for (D81). The type is in the key, so filtering by type
 * never splits a block.
 */
export function mergedGroups(
  rows: readonly Pick<CalendarRow, 'id' | 'kind' | 'name' | 'startDate' | 'endDate'>[],
  groupsOf: ReadonlyMap<number, readonly string[]>,
): Map<number, readonly string[]> {
  const forGroups = rows.filter(row => (groupsOf.get(row.id) ?? []).length > 0)
  const count = new Map<string, number>()
  for (const row of forGroups) count.set(mergeKey(row), (count.get(mergeKey(row)) ?? 0) + 1)
  return new Map(
    forGroups.flatMap(row =>
      (count.get(mergeKey(row)) ?? 0) > 1 ? [[row.id, groupsOf.get(row.id) ?? []] as const] : [],
    ),
  )
}

/**
 * The events as blocks: those of the same type, name, start and end, each for groups only, become one block (§6.1, D66:
 * « 2 groupes : NORD, SUD »); every other event is a block of its own.
 */
function blocksOf<T extends CalendarRow>(rows: readonly T[], groupsOf: ReadonlyMap<number, readonly string[]>) {
  const blocks: Together<T>[] = []
  const byKey = new Map<string, Together<T>>()
  for (const row of rows) {
    const groups = groupsOf.get(row.id) ?? []
    if (groups.length === 0) {
      blocks.push([{ row, groups }])
      continue
    }
    const key = mergeKey(row)
    const block = byKey.get(key)
    if (block != null) block.push({ row, groups })
    else {
      const started: Together<T> = [{ row, groups }]
      byKey.set(key, started)
      blocks.push(started)
    }
  }
  return blocks.map(together => (together.length === 1 ? together.map(({ row }) => ({ row, groups: [] })) : together))
}

/** A block's marks: dashed while any of its events is, grey only while none shows a schedule. */
function blockMarks<T extends CalendarRow>(together: Together<T>): CalendarMarks {
  const marks = together.map(({ row }) => marksOf(row))
  return { draft: marks.some(mark => mark.draft), noSchedule: marks.every(mark => mark.noSchedule) }
}

/**
 * The week as the calendar draws it (§6.1, TourB-Calendrier): events of whole days in the band across the top, each on
 * the first lane free over its days; events of hours in the day they start on, at their wall-clock hours in the
 * congregation's zone, those overlapping side by side; events for groups at the same hours as one block. An event of
 * hours never leaves its day: one going past midnight, whether stored ending the next day or (a type of hours crossing
 * midnight) before its own start, is drawn to midnight.
 */
export function weekCalendar<T extends CalendarRow>(
  rows: readonly T[],
  monday: string,
  timeZone: string,
  /** The groups each event is for, when it is for groups only. */
  groupsOf: ReadonlyMap<number, readonly string[]> = new Map(),
) {
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index))
  const sunday = days[6] as string
  const band: BandBlock<T>[] = []
  const timed: TimedBlock<T>[][] = days.map(() => [])

  const laneEnds: number[] = []
  const blocks = blocksOf(rows, groupsOf)
  const wholeDays = blocks
    .filter(together => together[0]?.row.allDay)
    .map(together => {
      const row = (together[0] as Together<T>[number]).row
      const first = dayOf(row.startDate, timeZone)
      const last = dayOf(row.endDate, timeZone)
      // Days are `YYYY-MM-DD`, compared as text.
      const column = first < monday ? 0 : days.indexOf(first)
      const end = last > sunday ? 6 : days.indexOf(last)
      return { row, together, first, last, column, end }
    })
    .filter(item => item.column >= 0 && item.end >= item.column)
    .sort((a, b) => a.column - b.column || b.end - a.end)
  for (const { row, together, first, last, column, end } of wholeDays) {
    const free = laneEnds.findIndex(laneEnd => laneEnd < column)
    const lane = free === -1 ? laneEnds.length : free
    laneEnds[lane] = end
    band.push({
      row,
      together,
      column,
      span: end - column + 1,
      lane,
      continued: first < monday,
      goesOn: last > sunday,
      marks: blockMarks(together),
    })
  }

  for (const together of blocks) {
    const row = (together[0] as Together<T>[number]).row
    if (row.allDay) continue
    const column = days.indexOf(dayOf(row.startDate, timeZone))
    if (column < 0) continue
    const start = minutesOf(row.startDate, timeZone)
    // An end equal to its start is a short block; one before it, or on a later day, goes past midnight.
    const sameDay = dayOf(row.endDate, timeZone) === days[column] && new Date(row.endDate) >= new Date(row.startDate)
    const end = sameDay ? minutesOf(row.endDate, timeZone) : DAY_MINUTES
    timed[column]?.push({ row, together, start, end, column: 0, columns: 1, marks: blockMarks(together) })
  }
  for (const day of timed) placeSideBySide(day)

  const placed = timed.flat()
  const earliest = Math.min(FIRST_HOUR, ...placed.map(block => Math.floor(block.start / 60)))
  const latest = Math.max(LAST_HOUR, ...placed.map(block => Math.ceil(Math.min(drawnEnd(block), DAY_MINUTES) / 60)))
  const drawn = [...band, ...placed].flatMap(block => block.together.map(each => each.row))
  return {
    days,
    band,
    lanes: laneEnds.length,
    timed,
    hours: { from: earliest, to: latest },
    drawn,
  } satisfies WeekCalendar<T>
}

/** Where a block's drawing ends: half an hour after its start at the least. */
function drawnEnd<T>(block: TimedBlock<T>): number {
  return Math.max(block.end, block.start + SHORTEST_BLOCK_MINUTES)
}

/**
 * Soonest first, the longer first at the same hour; each block takes the first column free at its start, and every block
 * of a run of overlapping ones shares that run's number of columns. A block counts as at least half an hour long, the
 * room it is drawn in.
 */
function placeSideBySide<T>(blocks: TimedBlock<T>[]) {
  blocks.sort((a, b) => a.start - b.start || b.end - a.end)
  let run: TimedBlock<T>[] = []
  let columnEnds: number[] = []
  let runEnd = -1
  const close = () => {
    for (const block of run) block.columns = columnEnds.length
    run = []
    columnEnds = []
  }
  for (const block of blocks) {
    if (block.start >= runEnd) close()
    const free = columnEnds.findIndex(columnEnd => columnEnd <= block.start)
    block.column = free === -1 ? columnEnds.length : free
    columnEnds[block.column] = drawnEnd(block)
    runEnd = Math.max(runEnd, drawnEnd(block))
    run.push(block)
  }
  close()
}

/** One day of the week as a phone shows it: its events of whole days starting there in the week, then its blocks. */
export interface AgendaDay<T> {
  day: string
  whole: BandBlock<T>[]
  timed: TimedBlock<T>[]
}

/**
 * The week on a phone (user, 2026-12-04): its days one under the other, only those holding something. An event of whole
 * days shows on its first day in the week, never again on the days it goes on; the blocks keep their order by hour.
 */
export function agendaDays<T>(week: Pick<WeekCalendar<T>, 'days' | 'band' | 'timed'>): AgendaDay<T>[] {
  return week.days
    .map((day, index) => ({
      day,
      whole: week.band.filter(block => block.column === index),
      timed: week.timed[index] ?? [],
    }))
    .filter(entry => entry.whole.length > 0 || entry.timed.length > 0)
}
