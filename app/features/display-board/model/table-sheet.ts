import { type BoardPerson, formatBoardPersonName } from '~/features/display-board/model/board-roster'
import { type EventsListTextBlock, textBlockOf } from '~/features/display-board/model/events-list-sheet'
import { addDays, dayOf, mondayOf } from '~/shared/utils/calendar-day'
import { formatEventDate } from '~/shared/utils/event-time'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// The « Tableau » document (spec event-documents §4.2): the events of one type from the current week on, one row each,
// and either the duties of one schedule as columns (the assignee in each cell) or the groups as columns (the duty each
// takes). The screen and the printed sheet both draw the plan this file makes.

export const TABLE_ORIENTATIONS = ['duties', 'groups'] as const
export type TableOrientation = (typeof TABLE_ORIENTATIONS)[number]

export const TABLE_ROW_LABELS = ['week', 'day'] as const
export type TableRowLabel = (typeof TABLE_ROW_LABELS)[number]

export const TABLE_RANGES = ['next-12-weeks', 'service-year'] as const
export type TableRange = (typeof TABLE_RANGES)[number]

/** How many columns a printed table holds before it splits in two, side by side. */
export const TABLE_COLUMNS_PER_PRINTED_TABLE = 8

/** Its configuration as stored: the type, its schedule, and the choices that read it. */
export interface TableConfig {
  kindId: number
  scheduleTemplateId: number
  orientation: TableOrientation
  rowLabel: TableRowLabel
  range: TableRange
  /** A text printed under the table, as the list document's. Empty when none. */
  text: string
}

/** Who holds a duty: a person, a publisher group, or a text (spec D13). `mine` is the reader's own group, screen only. */
export type TableHolder =
  | { kind: 'person'; person: Omit<BoardPerson, 'id'>; memberId: number | null }
  | { kind: 'group'; id: number; name: string; mine: boolean }
  | { kind: 'text'; text: string }

export interface TableDuty {
  /** The duty's position in its schedule: its column, in the duties orientation. */
  order: number
  name: string
  holder: TableHolder | null
}

/** An event as the document reads it: its duties of the chosen schedule, and what its shown answers say. */
export interface TableEvent {
  id: number
  startDate: Date
  endDate: Date
  /** For some only (D35): its reader's screen shows it, and it never prints. */
  restricted: boolean
  /** The shown choice answers, printed in bold beside the row. */
  markers: string[]
  /** The shown text answers: the week's instructions, printed under its row. */
  notes: string[]
  duties: TableDuty[]
}

export interface TableColumn {
  key: string
  label: string
}

export interface TableCell {
  /** What the cell holds, as paper prints it, or null for a duty or a group nobody holds: « — ». */
  text: string | null
  /** The person holding it, whose name the reading layer shows and the search lights up. */
  person: Omit<BoardPerson, 'id'> | null
  memberId: number | null
  /** The reader's own group, screen only. */
  mine: boolean
}

export interface TableRow {
  id: number
  label: string
  /** The week of today: highlighted on screen only. */
  current: boolean
  restricted: boolean
  markers: string[]
  notes: string[]
  cells: TableCell[]
}

export interface TablePlan {
  orientation: TableOrientation
  /** How the rows are labelled: names the first column. */
  rowLabel: TableRowLabel
  columns: TableColumn[]
  rows: TableRow[]
  text: EventsListTextBlock[]
}

interface PlanOptions {
  timeZone: string
  locale: string
  now: Date
}

/**
 * The days a table reads: from the Monday of the current week (no past row), up to `end` (exclusive). A next-12-weeks
 * table runs twelve weeks; a service-year one to the end of August, the service year (which starts in September).
 */
export function tableWindow(now: Date, timeZone: string, range: TableRange): { start: string; end: string } {
  const today = dayOf(now, timeZone)
  const start = mondayOf(today)
  if (range === 'next-12-weeks') return { start, end: addDays(start, 84) }
  const [year = 1970, month = 1] = today.split('-').map(Number)
  // September, 1-based: the service year runs from September to August.
  const serviceYear = month >= 9 ? year : year - 1
  return { start, end: `${serviceYear + 1}-09-01` }
}

function shortDay(date: Date, { timeZone, locale }: Pick<PlanOptions, 'timeZone' | 'locale'>): string {
  return formatEventDate(date, timeZone, locale, { day: 'numeric', month: 'short' })
}

/** The row's label: the span of its event (« 30 nov. – 6 déc. », « 5 – 6 déc. » within a month), or its first day. */
function rowLabel(event: TableEvent, config: TableConfig, options: PlanOptions): string {
  const { timeZone, locale } = options
  const first = shortDay(event.startDate, options)
  if (config.rowLabel === 'day') return sanitizeText(first)
  const firstDay = dayOf(event.startDate, timeZone)
  const lastDay = dayOf(event.endDate, timeZone)
  if (firstDay === lastDay) return sanitizeText(first)
  if (firstDay.slice(0, 7) === lastDay.slice(0, 7)) {
    return sanitizeText(`${Number(firstDay.slice(8))} – ${shortDay(event.endDate, { timeZone, locale })}`)
  }
  return sanitizeText(`${first} – ${shortDay(event.endDate, { timeZone, locale })}`)
}

function cellOf(duty: TableDuty | undefined): TableCell {
  const holder = duty?.holder
  if (holder == null) return { text: null, person: null, memberId: null, mine: false }
  switch (holder.kind) {
    case 'person':
      return {
        text: sanitizeText(formatBoardPersonName(holder.person).plain),
        person: holder.person,
        memberId: holder.memberId,
        mine: false,
      }
    case 'group':
      return { text: sanitizeText(formatGroupName(holder.name)), person: null, memberId: null, mine: holder.mine }
    case 'text':
      return { text: sanitizeText(holder.text), person: null, memberId: null, mine: false }
  }
}

/** The duties orientation: a column per duty position, the holder of each duty in each row. */
function dutyColumns(events: TableEvent[]): TableColumn[] {
  const names = new Map<number, string>()
  for (const event of events) {
    for (const duty of event.duties) if (!names.has(duty.order)) names.set(duty.order, duty.name)
  }
  return [...names.keys()]
    .sort((a, b) => a - b)
    .map(order => ({ key: `duty-${order}`, label: sanitizeText(names.get(order) ?? '') }))
}

function dutyCells(event: TableEvent, columns: TableColumn[]): TableCell[] {
  return columns.map(column => {
    const order = Number(column.key.slice('duty-'.length))
    return cellOf(event.duties.find(duty => duty.order === order))
  })
}

/**
 * The groups orientation: a column per group that holds a duty in the table, in the order the publisher groups
 * document lists them (by name), the duty it takes in each row.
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
 * The plan of the table: its rows from the events of the window, sorted by date; the columns of its orientation. A
 * table with no event has no rows and no columns.
 */
export function planTable(events: TableEvent[], config: TableConfig, options: PlanOptions): TablePlan {
  const sorted = [...events].sort((a, b) => a.startDate.getTime() - b.startDate.getTime() || a.id - b.id)
  const thisMonday = mondayOf(dayOf(options.now, options.timeZone))
  const text = textBlockOf(config.text)

  if (config.orientation === 'duties') {
    const columns = dutyColumns(sorted)
    return {
      orientation: 'duties',
      rowLabel: config.rowLabel,
      columns,
      text,
      rows: sorted.map(event => ({
        id: event.id,
        label: rowLabel(event, config, options),
        current: mondayOf(dayOf(event.startDate, options.timeZone)) === thisMonday,
        restricted: event.restricted,
        markers: event.markers.map(sanitizeText),
        notes: event.notes.map(sanitizeText),
        cells: dutyCells(event, columns),
      })),
    }
  }

  const groups = groupColumns(sorted, options.locale)
  return {
    orientation: 'groups',
    rowLabel: config.rowLabel,
    columns: groups.map(group => group.column),
    text,
    rows: sorted.map(event => ({
      id: event.id,
      label: rowLabel(event, config, options),
      current: mondayOf(dayOf(event.startDate, options.timeZone)) === thisMonday,
      restricted: event.restricted,
      markers: event.markers.map(sanitizeText),
      notes: event.notes.map(sanitizeText),
      cells: groupCells(event, groups),
    })),
  }
}
