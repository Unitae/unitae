import { type EventsListTextBlock, textBlockOf } from '~/features/display-board/model/events-list-sheet'
import {
  effectiveOrientation,
  type TableHolders,
  type TableOrientation,
} from '~/features/display-board/model/table-holders'
import { type TableNamePerson, tableNameTexts } from '~/features/display-board/model/table-names'
import { dayOf, mondayOf } from '~/shared/utils/calendar-day'
import { formatEventDate } from '~/shared/utils/event-time'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// The « Tableau de rotation »: the events of one type over N months from the first day of the current month, one row
// each, and either the tasks of one schedule as columns (the holder of each in its cell) or the groups as columns (the
// task each takes). The screen and the printed sheet both draw the plan this file makes.

export { TABLE_ORIENTATIONS, type TableOrientation } from '~/features/display-board/model/table-holders'

const emptyCell: TableCell = { text: null, person: null, memberId: null, mine: false }

export const TABLE_MONTHS = [3, 6, 12] as const
export type TableMonths = (typeof TABLE_MONTHS)[number]
/** The period a table reads when its admin chose none: three months. */
export const TABLE_DEFAULT_MONTHS: TableMonths = 3

/** How many columns a printed table holds before it splits in two, side by side. */
export const TABLE_COLUMNS_PER_PRINTED_TABLE = 8

/** Its configuration as stored: the type, its schedule, and the choices that read it. */
export interface TableConfig {
  kindId: number
  scheduleTemplateId: number
  orientation: TableOrientation
  months: TableMonths
  /** A text printed under the table, once. Empty when none. */
  text: string
}

/** Who holds a task: a person, a publisher group, or a text. `mine` is the reader's own group, screen only. */
export type TableHolder =
  | { kind: 'person'; person: Omit<TableNamePerson, 'memberId'>; memberId: number | null }
  | { kind: 'group'; id: number; name: string; mine: boolean }
  | { kind: 'text'; text: string }

export interface TableDuty {
  /** The task's position in its schedule: its column, in the tasks orientation. */
  order: number
  name: string
  holder: TableHolder | null
}

/** An event as the table reads it: its tasks of the chosen schedule, and the choice answers the type shows. */
export interface TableEvent {
  id: number
  startDate: Date
  endDate: Date
  /** For some only: its reader's screen shows it, and it never prints. */
  restricted: boolean
  /** The shown choice answers, printed in bold beside the row. */
  markers: string[]
  duties: TableDuty[]
}

export interface TableColumn {
  key: string
  label: string
}

export interface TableCell {
  /** What the cell holds, as paper prints it, or null for a task or a group nobody holds: « — ». */
  text: string | null
  /** The person holding it, whose name the reading layer shows and the search lights up. */
  person: Omit<TableNamePerson, 'memberId'> | null
  memberId: number | null
  /** The reader's own group, screen only. */
  mine: boolean
}

export interface TableRow {
  id: number
  label: string
  /** The week of today: highlighted on screen only. */
  current: boolean
  /** A week that ended before this one: the phone list leaves it out. */
  past: boolean
  /** A weekend row: its days are a Saturday and a Sunday. */
  weekend: boolean
  restricted: boolean
  markers: string[]
  cells: TableCell[]
}

export interface TablePlan {
  orientation: TableOrientation
  /** The first column's head: « Week-end » when every row is a weekend, « Semaine » otherwise. */
  rowHead: 'weekend' | 'week'
  columns: TableColumn[]
  rows: TableRow[]
  text: EventsListTextBlock[]
}

interface PlanOptions {
  timeZone: string
  locale: string
  now: Date
  /** The holders of the schedule's tasks: one column per group is offered only when they are groups. */
  holders: TableHolders
}

/**
 * The days a table reads: from the first day of the current month, for `months` months (exclusive end). An event
 * still under way on that day counts, as its row is the one it was in.
 */
export function tableWindow(now: Date, timeZone: string, months: TableMonths): { start: string; end: string } {
  const start = `${dayOf(now, timeZone).slice(0, 7)}-01`
  return { start, end: addMonths(start, months) }
}

/** The first day of the month `months` after the day `day` (a yyyy-mm-dd), on the first of its month. */
export function addMonths(day: string, months: number): string {
  const [year = 1970, month = 1] = day.split('-').map(Number)
  const index = month - 1 + months
  const target = new Date(Date.UTC(year, index, 1))
  return target.toISOString().slice(0, 10)
}

function shortDay(date: Date, { timeZone, locale }: Pick<PlanOptions, 'timeZone' | 'locale'>): string {
  return formatEventDate(date, timeZone, locale, { day: 'numeric', month: 'short' })
}

function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay()
}

/** A weekend row: its days are a Saturday and a Sunday, or one of them. */
function isWeekend(firstDay: string, lastDay: string): boolean {
  const days = [firstDay, lastDay].map(weekdayOf)
  return days.every(day => day === 0 || day === 6)
}

/**
 * The row's label, from the days of its event: « 12 – 13 déc. » for a weekend, « 7 – 13 déc. » for a week (a span
 * within one month reads its first day alone), « 28 déc. – 3 janv. » across two. A single day reads « 12 déc. ».
 */
function rowLabel(event: TableEvent, options: PlanOptions): string {
  const { timeZone } = options
  const first = shortDay(event.startDate, options)
  const firstDay = dayOf(event.startDate, timeZone)
  const lastDay = dayOf(event.endDate, timeZone)
  if (firstDay === lastDay) return sanitizeText(first)
  const last = shortDay(event.endDate, options)
  if (firstDay.slice(0, 7) === lastDay.slice(0, 7)) return sanitizeText(`${Number(firstDay.slice(8))} – ${last}`)
  return sanitizeText(`${first} – ${last}`)
}

/** Each person's printed name, by identity, over every person the rows hold. */
function namesOf(events: TableEvent[]): Map<string, string> {
  const persons: TableNamePerson[] = []
  for (const event of events) {
    for (const duty of event.duties) {
      if (duty.holder?.kind === 'person') {
        persons.push({ ...duty.holder.person, memberId: duty.holder.memberId })
      }
    }
  }
  return tableNameTexts(persons)
}

function identityOfHolder(person: Omit<TableNamePerson, 'memberId'>, memberId: number | null): string {
  return memberId != null ? `m${memberId}` : `n${person.firstname}\u0000${person.lastname}`
}

function cellOf(duty: TableDuty | undefined, names: Map<string, string>): TableCell {
  const holder = duty?.holder
  if (holder == null) return { text: null, person: null, memberId: null, mine: false }
  switch (holder.kind) {
    case 'person': {
      const name = names.get(identityOfHolder(holder.person, holder.memberId))
      return {
        text: sanitizeText(name ?? ''),
        person: holder.person,
        memberId: holder.memberId,
        mine: false,
      }
    }
    case 'group':
      return { text: sanitizeText(formatGroupName(holder.name)), person: null, memberId: null, mine: holder.mine }
    case 'text':
      return { text: sanitizeText(holder.text), person: null, memberId: null, mine: false }
  }
}

/** The tasks orientation: a column per task position, the holder of each task in each row. */
function dutyColumns(events: TableEvent[]): TableColumn[] {
  const names = new Map<number, string>()
  for (const event of events) {
    for (const duty of event.duties) if (!names.has(duty.order)) names.set(duty.order, duty.name)
  }
  return [...names.keys()]
    .sort((a, b) => a - b)
    .map(order => ({ key: `duty-${order}`, label: sanitizeText(names.get(order) ?? '') }))
}

function dutyCells(event: TableEvent, columns: TableColumn[], names: Map<string, string>): TableCell[] {
  return columns.map(column => {
    const order = Number(column.key.slice('duty-'.length))
    return cellOf(
      event.duties.find(duty => duty.order === order),
      names,
    )
  })
}

/**
 * The groups orientation: a column per group that holds a task in the table, in the order the publisher groups
 * document lists them (by name), the task it takes in each row.
 */
function groupColumns(events: TableEvent[], locale: string): { id: number; column: TableColumn }[] {
  const groups = new Map<number, string>()
  for (const event of events) {
    for (const duty of event.duties) {
      if (duty.holder?.kind === 'group') groups.set(duty.holder.id, duty.holder.name)
    }
  }
  return [...groups.entries()]
    .sort(([, a], [, b]) => a.localeCompare(b, locale))
    .map(([id, name]) => ({ id, column: { key: `group-${id}`, label: sanitizeText(formatGroupName(name)) } }))
}

function groupCells(event: TableEvent, groups: { id: number }[]): TableCell[] {
  return groups.map(({ id }) => {
    const duty = event.duties.find(each => each.holder?.kind === 'group' && each.holder.id === id)
    if (duty == null || duty.holder?.kind !== 'group') return { text: null, person: null, memberId: null, mine: false }
    return { text: sanitizeText(duty.name), person: null, memberId: null, mine: duty.holder.mine }
  })
}

/**
 * Whether every task the rows hold is held by a group, or by nobody: the one-column-per-group layout shows nothing else.
 */
function heldByGroupsOnly(events: TableEvent[]): boolean {
  return events.every(event => event.duties.every(duty => duty.holder == null || duty.holder.kind === 'group'))
}

/**
 * The plan of the table: its rows from the events of the window, sorted by date; the columns of its orientation. The
 * stored « per group » layout prints only when the schedule's tasks are held by groups and the rows hold no person and no
 * text; otherwise one column per task. A table with no event has no rows and no columns.
 */
export function planTable(events: TableEvent[], config: TableConfig, options: PlanOptions): TablePlan {
  const sorted = [...events].sort((a, b) => a.startDate.getTime() - b.startDate.getTime() || a.id - b.id)
  const thisMonday = mondayOf(dayOf(options.now, options.timeZone))
  const text = textBlockOf(config.text)
  const orientation =
    effectiveOrientation(config.orientation, options.holders) === 'groups' && heldByGroupsOnly(sorted)
      ? 'groups'
      : 'duties'
  const names = namesOf(sorted)
  const rowsOf = (cells: (event: TableEvent) => TableCell[]) =>
    sorted.map(event => {
      const firstDay = dayOf(event.startDate, options.timeZone)
      const lastDay = dayOf(event.endDate, options.timeZone)
      const monday = mondayOf(firstDay)
      return {
        id: event.id,
        label: rowLabel(event, options),
        current: monday === thisMonday,
        past: monday < thisMonday,
        restricted: event.restricted,
        markers: event.markers.map(sanitizeText),
        weekend: isWeekend(firstDay, lastDay),
        cells: cells(event),
      }
    })

  if (orientation === 'duties') {
    const columns = dutyColumns(sorted)
    const rows = rowsOf(event => dutyCells(event, columns, names))
    return { orientation, rowHead: rowHeadOf(rows), columns, text, rows }
  }

  const groups = groupColumns(sorted, options.locale)
  const rows = rowsOf(event => groupCells(event, groups))
  return {
    orientation,
    rowHead: rowHeadOf(rows),
    columns: groups.map(group => group.column),
    text,
    rows,
  }
}

function rowHeadOf(rows: TableRow[]): TablePlan['rowHead'] {
  return rows.length > 0 && rows.every(row => row.weekend) ? 'weekend' : 'week'
}

/**
 * The plan as it prints: the rows that never print are left out, and in the groups orientation so are the groups that
 * hold nothing in the rows left (a column of nothing would print as a blank). The screen keeps the whole plan.
 */
export function printablePlan(plan: TablePlan): TablePlan {
  const rows = plan.rows.filter(row => !row.restricted)
  if (plan.orientation === 'duties') return { ...plan, rows, rowHead: rowHeadOf(rows) }
  const kept = plan.columns
    .map((column, index) => ({ column, index }))
    .filter(({ index }) => rows.some(row => row.cells[index]?.text != null))
  const project = (row: TableRow): TableRow => ({
    ...row,
    cells: kept.map(({ index }) => row.cells[index] ?? emptyCell),
  })
  return {
    ...plan,
    rows: rows.map(project),
    columns: kept.map(({ column }) => column),
    rowHead: rowHeadOf(rows),
  }
}
