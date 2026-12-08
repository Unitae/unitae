import { type BoardPerson, formatBoardPersonName } from '~/features/display-board/model/board-roster'
import { listDatesOf } from '~/features/display-board/model/events-list-dates'
import { formatEventWhen } from '~/features/events'
import { combineLocalDateTime, formatDateForInput, formatEventDate } from '~/shared/utils/event-time'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// The « Liste d’évènements » plan: the events of the chosen types from today on, in date order across all of them.
// The screen and the printed sheet both read this plan; how it is laid out (headings or a compact list, the date
// block, the pages) is decided from it in events-list-shape and events-list-pages.

/** How far ahead the document reads: in whole months from today, or every event created. */
export type EventsListHorizon = 3 | 6 | 12 | 'all'

export interface EventsListConfig {
  /** The event types the document lists. */
  kinds: number[]
  horizon: EventsListHorizon
  /** Whether a timed event shows its hours. A whole-day event never has any. */
  showHours: boolean
  /** A text printed under the list: plain paragraphs and « - » lines. Empty when none. */
  text: string
}

/** One answer the document shows: a question of the type that is marked « affiché sur les documents ». */
export interface EventsListAnswer {
  label: string
  /** The question's type, as the type keeps it: a date reads as its local day, a person by name. */
  type: string
  value: string
  /** The person an answer names, when the question asks for one. */
  member: BoardPerson | null
}

/** An event as the document reads it: the query has already kept to its published schedules and its type's answers. */
export interface EventsListEvent {
  id: number
  name: string
  kindId: number
  kindName: string
  startDate: Date
  endDate: Date
  allDay: boolean
  /** For some only: its reader's screen shows it, and it never prints. */
  restricted?: boolean
  /** The answers to the type's shown questions, in the question order. */
  answers: EventsListAnswer[]
}

/** One event, as the list prints it: its values read without their labels, one line each. */
export interface EventsListRow {
  id: number
  kindId: number
  /** Its own name, or its type's when it has none: the heading it gathers under with the others of that name and type. */
  heading: string
  /** The month it starts in, as a key that sorts (« 2026-12 »), and its label (« Décembre 2026 »). */
  month: string
  monthLabel: string
  /** Its day or days, then its hours when they show: « vendredi 29 janvier 2027 · 14:00 ». */
  date: string
  /** Its date for a line of the compact list: « mar. 8 déc. », or both ends of a run of days. */
  shortDate: string
  /** Its start hour for a line of the compact list, or null for a whole-day event or when the hours are hidden. */
  time: string | null
  /** What the type shows on documents, each value on its own line, joined by « · » when printed inline. */
  values: string[]
  /** The people its answers name, as the board’s search reads them. */
  people: BoardPerson[]
  /** For some only: never printed. */
  restricted: boolean
}

/** A block of the text under the list: a paragraph, or the consecutive list lines as one list. `id` is its place. */
export type EventsListTextBlock =
  | { id: number; kind: 'paragraph'; text: string }
  | { id: number; kind: 'list'; items: string[] }

export interface EventsListPlan {
  /** Every event of the chosen types in the window, in date order. Restricted ones included: paper drops them. */
  rows: EventsListRow[]
  text: EventsListTextBlock[]
}

export interface PlanOptions {
  timeZone: string
  locale: string
}

const LIST_MARK = /^\s*[-•*]\s+/
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The text block as paragraphs and lists: blank lines end a paragraph, and a paragraph keeps its other line breaks;
 * « - », « • » or « * » lines are list items, and consecutive ones make one list.
 */
export function textBlockOf(text: string): EventsListTextBlock[] {
  const blocks: EventsListTextBlock[] = []
  let paragraph: string[] = []
  const flush = () => {
    const joined = paragraph.join('\n').trim()
    if (joined !== '') blocks.push({ id: blocks.length, kind: 'paragraph', text: sanitizeText(joined) })
    paragraph = []
  }
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') {
      flush()
      continue
    }
    if (!LIST_MARK.test(raw)) {
      paragraph.push(raw.trim())
      continue
    }
    flush()
    const item = sanitizeText(raw.replace(LIST_MARK, '').trim())
    if (item === '') continue
    const last = blocks.at(-1)
    if (last?.kind === 'list') last.items.push(item)
    else blocks.push({ id: blocks.length, kind: 'list', items: [item] })
  }
  flush()
  return blocks
}

/** A stored answer as its lines: a date in words, a person by name, anything else one line per line of the answer. */
function linesOf(answer: EventsListAnswer, { locale }: Pick<PlanOptions, 'locale'>): string[] {
  if (answer.type === 'person') {
    return answer.member == null ? [] : [sanitizeText(formatBoardPersonName(answer.member).plain)]
  }
  const value = answer.value.trim()
  if (value === '') return []
  if (answer.type === 'date' && LOCAL_DAY.test(value)) {
    const [year = 1970, month = 1, day = 1] = value.split('-').map(Number)
    // Noon UTC names the same local day in every zone the day could be read in.
    const noon = new Date(Date.UTC(year, month - 1, day, 12))
    return [
      sanitizeText(
        formatEventDate(noon, 'UTC', locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      ),
    ]
  }
  return value
    .split('\n')
    .map(line => sanitizeText(line.trim()))
    .filter(line => line !== '')
}

/** An event's name when it is not its type's, which a new event copies; its type's name otherwise. */
function headingOf(event: EventsListEvent): string {
  const name = event.name.trim()
  const kindName = event.kindName.trim()
  return sanitizeText(name === '' || name === kindName ? kindName : name)
}

/** The short date of a line: « mar. 8 déc. », or both ends of a run of days, « mar. 22 déc. – dim. 27 déc. ». */
function shortDateOf(event: EventsListEvent, { timeZone, locale }: PlanOptions): string {
  const short = { weekday: 'short', day: 'numeric', month: 'short' } as const
  const first = formatEventDate(event.startDate, timeZone, locale, short)
  const last = formatDateForInput(event.endDate, timeZone)
  const firstDay = formatDateForInput(event.startDate, timeZone)
  if (last === firstDay) return sanitizeText(first)
  return sanitizeText(`${first} – ${formatEventDate(event.endDate, timeZone, locale, short)}`)
}

/** The month an event starts in, as a sorting key and as its heading (« Décembre 2026 »). */
function monthOf(event: EventsListEvent, { timeZone, locale }: PlanOptions): { month: string; label: string } {
  const label = formatEventDate(event.startDate, timeZone, locale, { month: 'long', year: 'numeric' })
  const capitalised = label.charAt(0).toLocaleUpperCase(locale) + label.slice(1)
  return { month: formatDateForInput(event.startDate, timeZone).slice(0, 7), label: sanitizeText(capitalised) }
}

function rowOf(event: EventsListEvent, options: PlanOptions, showHours: boolean): EventsListRow {
  // Its day or run of days, then its hours when they show: a whole-day event has none, so its hours list is empty.
  const when = formatEventWhen(event, options.timeZone, options.locale).map(sanitizeText)
  const dates = listDatesOf(
    event.startDate,
    event.allDay ? event.endDate : event.startDate,
    options.timeZone,
    options.locale,
  )
  const { month, label } = monthOf(event, options)
  return {
    id: event.id,
    kindId: event.kindId,
    heading: headingOf(event),
    month,
    monthLabel: label,
    date: [dates, ...(showHours ? when.slice(1) : [])].join(' · '),
    shortDate: shortDateOf(event, options),
    time:
      showHours && !event.allDay
        ? sanitizeText(
            // A time formatter, not a date one: a date formatter would add the day to the hour.
            new Intl.DateTimeFormat(options.locale, {
              timeZone: options.timeZone,
              hour: '2-digit',
              minute: '2-digit',
            }).format(event.startDate),
          )
        : null,
    values: event.answers.flatMap(answer => linesOf(answer, options)),
    people: event.answers.flatMap(answer => (answer.type === 'person' && answer.member != null ? [answer.member] : [])),
    ...(event.restricted === true ? { restricted: true } : { restricted: false }),
  }
}

/**
 * The plan of the list: the events of the chosen types, from the window's first day, in date order whatever their
 * type, the same date ordering the screen and the sheet share.
 */
export function planEventsList(
  events: EventsListEvent[],
  config: EventsListConfig,
  options: PlanOptions,
): EventsListPlan {
  const chosen = new Set(config.kinds)
  const rows = events
    .filter(event => chosen.has(event.kindId))
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime() || a.id - b.id)
    .map(event => rowOf(event, options, config.showHours))
  return { rows, text: textBlockOf(config.text) }
}

/**
 * What the document lists, as a window: from the start of today in the congregation's zone (a whole-day event still
 * under way counts), up to the same day `horizon` months on, exclusive. `end` is null for every event created.
 */
export function eventsListWindow(
  now: Date,
  timeZone: string,
  horizon: EventsListHorizon,
): { start: Date; end: Date | null } {
  const today = formatDateForInput(now, timeZone)
  const start = combineLocalDateTime(today, '00:00', timeZone)
  if (horizon === 'all') return { start, end: null }
  const [year = 1970, month = 1, day = 1] = today.split('-').map(Number)
  const monthIndex = month - 1 + horizon
  const targetYear = year + Math.floor(monthIndex / 12)
  const targetMonth = monthIndex % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const targetDay = String(Math.min(day, lastDay)).padStart(2, '0')
  const targetMonthText = String(targetMonth + 1).padStart(2, '0')
  const end = combineLocalDateTime(`${targetYear}-${targetMonthText}-${targetDay}`, '00:00', timeZone)
  return { start, end }
}
