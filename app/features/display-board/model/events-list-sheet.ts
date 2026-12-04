import { type BoardPerson, formatBoardPersonName } from '~/features/display-board/model/board-roster'
import { formatEventWhen } from '~/features/events'
import { combineLocalDateTime, formatDateForInput, formatEventDate } from '~/shared/utils/event-time'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// The « Liste d’évènements » document (spec event-documents §4.1): the events of the chosen kinds from today on, grouped
// by kind, sorted by date. The screen and the printed sheet both draw the plan this file makes, so they cannot differ.
// It flows over as many pages as it needs: no measuring, no size to fit.

/** How far ahead the document reads: in whole months from today, or every event created. */
export type EventsListHorizon = 3 | 6 | 12 | 'all'

export interface EventsListConfig {
  /** The event kinds the document lists, in the order it shows them. */
  kinds: number[]
  horizon: EventsListHorizon
  /** Whether a timed event shows its hours under its day; a whole-day event never has any. */
  showHours: boolean
  /** A text printed under the list: plain paragraphs and « - » lines. Empty when none. */
  text: string
}

/** One answer the document shows: a question of the kind that is marked « affiché sur les documents » (D15). */
export interface EventsListAnswer {
  label: string
  /** The question's type, as the kind keeps it: a date reads as its local day, a person by name. */
  type: string
  value: string
  /** The person an answer names, when the question asks for one. */
  member: BoardPerson | null
}

/** An event as the document reads it: the query has already kept to its published schedules and its kind's answers. */
export interface EventsListEvent {
  id: number
  name: string
  kindId: number
  kindName: string
  startDate: Date
  endDate: Date
  allDay: boolean
  /** For some only (D35): its reader's screen shows it, and it never prints. */
  restricted?: boolean
  /** The answers to the kind's shown questions, in the question order. */
  answers: EventsListAnswer[]
}

export interface EventsListEntry {
  id: number
  /** Its own name, null when it is its kind's: the group's heading already says it. */
  title: string | null
  /** The day or days, then the hours (a timed event), as the event page writes them. */
  when: string[]
  fields: { label: string; lines: string[] /** A person's name, as the search reads it. */; person: boolean }[]
  /** For some only (D35): never printed. */
  restricted?: true
}

export interface EventsListGroup {
  kindId: number
  name: string
  entries: EventsListEntry[]
}

/** A block of the text under the list: a paragraph, or the consecutive list lines as one list. `id` is its place. */
export type EventsListTextBlock =
  | { id: number; kind: 'paragraph'; text: string }
  | { id: number; kind: 'list'; items: string[] }

export interface EventsListPlan {
  groups: EventsListGroup[]
  text: EventsListTextBlock[]
}

interface PlanOptions {
  timeZone: string
  locale: string
}

const LIST_MARK = /^\s*[-•*]\s+/
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The text block as paragraphs and lists: blank lines end a paragraph; « - », « • » or « * » lines are list items, and
 * consecutive ones make one list.
 */
export function textBlockOf(text: string): EventsListTextBlock[] {
  const blocks: EventsListTextBlock[] = []
  let paragraph: string[] = []
  const flush = () => {
    const joined = paragraph.join(' ').trim()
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

/** An event's name when it is not its kind's, which a new event copies; null when it would only repeat the heading. */
function ownName(event: EventsListEvent): string | null {
  const name = event.name.trim()
  return name === '' || name === event.kindName.trim() ? null : sanitizeText(name)
}

function entryOf(event: EventsListEvent, options: PlanOptions, showHours: boolean): EventsListEntry {
  const when = formatEventWhen(event, options.timeZone, options.locale).map(sanitizeText)
  return {
    id: event.id,
    title: ownName(event),
    // Its day first, then its hours: hidden, the day stays.
    when: showHours ? when : when.slice(0, 1),
    fields: event.answers
      .map(answer => ({
        label: sanitizeText(answer.label),
        lines: linesOf(answer, options),
        person: answer.type === 'person',
      }))
      .filter(field => field.lines.length > 0),
    ...(event.restricted === true ? { restricted: true as const } : {}),
  }
}

/**
 * The plan of the list: each chosen kind's events, the kinds in the order the document chooses them, a kind with no
 * event left out, each kind's events by date.
 */
export function planEventsList(
  events: EventsListEvent[],
  config: EventsListConfig,
  options: PlanOptions,
): EventsListPlan {
  const groups: EventsListGroup[] = []
  for (const kindId of config.kinds) {
    const own = events
      .filter(event => event.kindId === kindId)
      .sort((a, b) => a.startDate.getTime() - b.startDate.getTime() || a.id - b.id)
    const first = own[0]
    if (first == null) continue
    groups.push({
      kindId,
      name: sanitizeText(first.kindName),
      entries: own.map(event => entryOf(event, options, config.showHours)),
    })
  }
  return { groups, text: textBlockOf(config.text) }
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
