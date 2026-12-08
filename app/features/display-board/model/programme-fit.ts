import {
  assigneeRuns,
  durationText,
  formatMeetingDate,
  PROGRAMME_LINE_HEIGHT,
  type ProgrammeUnit,
  serviceRuns,
  TRACK_INDENT,
  topicRuns,
  trackLabel,
} from '~/features/display-board/model/programme-sheet'
import { countPages, fewestPagesSize } from '~/features/display-board/model/sheet-fit'
import {
  AUTO_FIT_SIZES,
  ENTRY_RULE_HEIGHT,
  mastheadHeight,
  SAFE_FILL,
  sheetContentBox,
} from '~/features/display-board/model/sheet-page'
import {
  runsWidth,
  type TextMeasurer,
  type TextRun,
  widestWord,
  wrapLines,
} from '~/features/display-board/model/sheet-text'
import { groupPartsBySlot } from '~/features/events'
import * as m from '~/i18n/paraglide/messages'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// The printed programme's text size and columns, planned page by page: the largest size from 12 to 9pt that keeps the
// programme on the fewest pages, every word inside its column. A meeting never breaks across pages (unless it is taller
// than one, then it flows), and the masthead and the attendance line are taken off the first page. Every height below is
// the one ProgrammeDocument draws with: the numbers come from `programmeSpacing`, which both read.

/** The gap between a part's topic, its duration and its assignee columns, in points. */
export const PROGRAMME_GAP = 12
/** The assignee column never takes more than this share of the line. */
const WHO_MAX_SHARE = 0.42
/** Kept free on every measured line, in points: react-pdf rounds widths, and a line measured by a hair wraps on paper. */
const TEXT_SAFETY = 2
/** The rule a part row and a service row print, in points. */
const RULE = 0.5
const SERVICE_TITLE_RULE = 0.75
const DATE_SCALE = 1.4
const TEMPLATE_SCALE = 1.6
const SERVICE_NAME_SHARE = 0.4

/** Vertical spacing of the programme, scaled with its text size (the margins were drawn at a tenth of the size). */
export function programmeSpacing(size: number) {
  const k = size / 10
  return {
    templateTop: 6 * k,
    templateBottom: 8 * k,
    meetingBottom: 12 * k,
    headingBottom: 2 * k,
    attendanceBottom: 10 * k,
    section: 6 * k,
    rowPadding: 2.5 * k,
    servicesTop: 6 * k,
    servicesPadding: 4 * k,
    serviceRowPadding: 1.5 * k,
  }
}

export interface ProgrammeColumns {
  /** The duration column's width; 0 when no part of the sheet has a duration. */
  duration: number
  /** The assignee column's width, names right-aligned in it. */
  who: number
}

export interface ProgrammeFitInput {
  units: ProgrammeUnit[]
  /** The attendance line, already written, or null when the sheet shows none. */
  attendanceText: string | null
  timezone: string
  measurer: TextMeasurer
}

export interface ProgrammeFit {
  size: number
  columns: ProgrammeColumns
  pages: number
  /** False when a word or a meeting cannot fit its column or page at this size. */
  fits: boolean
  /** Per meeting: whether it fits a page, so it is kept whole; a taller one is allowed to flow over pages. */
  keepWhole: boolean[]
}

const PAGE = sheetContentBox('portrait')

function allParts(units: ProgrammeUnit[]) {
  return units.flatMap(unit => (unit.showParts ? unit.event.eventParts : []))
}

/** The columns at `size`: the duration as wide as the longest « 10 min », the names as wide as the widest, capped. */
export function programmeColumns(units: ProgrammeUnit[], size: number, measurer: TextMeasurer): ProgrammeColumns {
  const parts = allParts(units)
  const durations = parts.flatMap(part => (part.durationMin != null ? [durationText(part)] : []))
  const duration =
    durations.length > 0 ? Math.max(...durations.map(text => measurer.width(text, 'regular') * size)) + TEXT_SAFETY : 0
  const widest = Math.max(0, ...parts.map(part => runsWidth(assigneeRuns(part), measurer, size)))
  const who = Math.min(WHO_MAX_SHARE * PAGE.width, widest + TEXT_SAFETY)
  return { duration, who }
}

/** The width a part's topic has, with the columns beside it and `indent` taken off its left. */
function topicRoomOf(columns: ProgrammeColumns, indent: number): number {
  const beside = columns.duration > 0 ? columns.duration + PROGRAMME_GAP : 0
  return PAGE.width - indent - beside - columns.who - PROGRAMME_GAP - TEXT_SAFETY
}

function linesOf(runs: TextRun[], measurer: TextMeasurer, size: number, width: number): number {
  return wrapLines(runs, measurer, size, width).length
}

/** A part's row (or a track's row when `indent` is set): its tallest column, and its rule. */
function rowHeight(
  topic: TextRun[],
  who: TextRun[],
  size: number,
  measurer: TextMeasurer,
  columns: ProgrammeColumns,
  indent: number,
): number {
  const lines = Math.max(
    linesOf(topic, measurer, size, topicRoomOf(columns, indent)),
    linesOf(who, measurer, size, columns.who - TEXT_SAFETY),
  )
  return lines * size * PROGRAMME_LINE_HEIGHT + 2 * programmeSpacing(size).rowPadding + RULE
}

function slotHeight(
  slot: { parts: ProgrammeUnit['event']['eventParts'] },
  size: number,
  measurer: TextMeasurer,
  columns: ProgrammeColumns,
): number {
  const [first] = slot.parts
  if (slot.parts.length === 1) return rowHeight(topicRuns(first), assigneeRuns(first), size, measurer, columns, 0)
  // A part held in several rooms: its topic line, then each room's row under it.
  const spacing = programmeSpacing(size)
  const topicLines = linesOf(topicRuns(first), measurer, size, topicRoomOf(columns, 0) + (columns.who + PROGRAMME_GAP))
  const topic = topicLines * size * PROGRAMME_LINE_HEIGHT + spacing.rowPadding
  return slot.parts.reduce(
    (total, part, index) =>
      total +
      rowHeight(
        [{ text: trackLabel(part, index), weight: 'regular' }],
        assigneeRuns(part),
        size,
        measurer,
        columns,
        TRACK_INDENT,
      ),
    topic,
  )
}

/** The heading of a meeting: its date, and its event's name at the right, when they share a line. */
function headingHeight(unit: ProgrammeUnit, timezone: string, size: number, measurer: TextMeasurer): number {
  const dateSize = DATE_SCALE * size
  const date = formatMeetingDate(unit.event.startDate, timezone)
  const dateWidth = measurer.width(date, 'bold') * dateSize
  const name = sanitizeText(unit.event.name)
  const nameRoom = Math.max(PAGE.width - dateWidth - 8, PAGE.width * 0.3) - TEXT_SAFETY
  const lines = Math.max(
    linesOf([{ text: date, weight: 'bold' }], measurer, dateSize, PAGE.width - TEXT_SAFETY) * dateSize,
    linesOf([{ text: name, weight: 'regular' }], measurer, size, nameRoom) * size,
  )
  return lines * PROGRAMME_LINE_HEIGHT + programmeSpacing(size).headingBottom
}

/** A service group's block: its rule and padding, its title when shown, and its services two to a row. */
function servicesHeight(
  group: ProgrammeUnit['serviceGroups'][number],
  titled: boolean,
  size: number,
  measurer: TextMeasurer,
): number {
  const spacing = programmeSpacing(size)
  const half = (PAGE.width - 10) / 2
  const nameRoom = SERVICE_NAME_SHARE * half - TEXT_SAFETY
  const whoRoom = (1 - SERVICE_NAME_SHARE) * half - TEXT_SAFETY
  const title = titled
    ? linesOf(
        [{ text: sanitizeText(group.title ?? m.board_programme_services_title()), weight: 'bold' }],
        measurer,
        size,
        PAGE.width,
      ) *
      size *
      PROGRAMME_LINE_HEIGHT
    : 0
  const cells = group.services.map(service => {
    const name = linesOf([{ text: sanitizeText(service.name), weight: 'regular' }], measurer, size, nameRoom)
    const who = linesOf(serviceRuns(service), measurer, size, whoRoom)
    return Math.max(name, who) * size * PROGRAMME_LINE_HEIGHT + 2 * spacing.serviceRowPadding
  })
  let rows = 0
  for (let index = 0; index < cells.length; index += 2) rows += Math.max(cells[index], cells[index + 1] ?? 0)
  return spacing.servicesTop + spacing.servicesPadding + SERVICE_TITLE_RULE + title + rows
}

/** Whether every word of a unit fits the column it is set in. */
function wordsFit(unit: ProgrammeUnit, size: number, measurer: TextMeasurer, columns: ProgrammeColumns): boolean {
  const parts = unit.showParts ? unit.event.eventParts : []
  const partsFit = parts.every(part => {
    const topic = widestWord(topicRuns(part), measurer, size) <= topicRoomOf(columns, 0)
    const who = widestWord(assigneeRuns(part), measurer, size) <= columns.who - TEXT_SAFETY
    return topic && who
  })
  const half = (PAGE.width - 10) / 2
  const servicesFit = unit.serviceGroups.every(group =>
    group.services.every(
      service =>
        widestWord([{ text: sanitizeText(service.name), weight: 'regular' }], measurer, size) <=
          SERVICE_NAME_SHARE * half - TEXT_SAFETY &&
        widestWord(serviceRuns(service), measurer, size) <= (1 - SERVICE_NAME_SHARE) * half - TEXT_SAFETY,
    ),
  )
  return partsFit && servicesFit
}

/** One meeting's block: its template heading when it opens a template, its heading, parts, and services. */
export function unitHeight(
  unit: ProgrammeUnit,
  index: number,
  size: number,
  measurer: TextMeasurer,
  timezone: string,
  columns: ProgrammeColumns,
): number {
  const spacing = programmeSpacing(size)
  const first = index === 0 || unit.templateHeading != null
  let height = first ? 0 : ENTRY_RULE_HEIGHT
  if (unit.templateHeading) {
    const lines = linesOf(
      [{ text: sanitizeText(unit.templateHeading), weight: 'bold' }],
      measurer,
      TEMPLATE_SCALE * size,
      PAGE.width - TEXT_SAFETY,
    )
    height += spacing.templateTop + lines * TEMPLATE_SCALE * size * PROGRAMME_LINE_HEIGHT + spacing.templateBottom
  }
  height += headingHeight(unit, timezone, size, measurer)
  if (unit.showParts) {
    for (const group of groupPartsBySlot(unit.event.eventParts)) {
      if (group.section !== '') {
        const lines = linesOf([{ text: sanitizeText(group.section), weight: 'bold' }], measurer, size, PAGE.width)
        height += spacing.section + lines * size * PROGRAMME_LINE_HEIGHT
      }
      for (const slot of group.slots) height += slotHeight(slot, size, measurer, columns)
    }
  }
  const titled = unit.serviceGroups.length > 1
  for (const group of unit.serviceGroups) {
    height += servicesHeight(group, titled || group.title != null, size, measurer)
  }
  return height + spacing.meetingBottom
}

function planAt(input: ProgrammeFitInput, size: number): ProgrammeFit {
  const { units, attendanceText, timezone, measurer } = input
  const columns = programmeColumns(units, size, measurer)
  const spacing = programmeSpacing(size)
  const page = PAGE.height * SAFE_FILL
  const attendance =
    attendanceText == null
      ? 0
      : linesOf([{ text: attendanceText, weight: 'regular' }], measurer, size, PAGE.width) *
          size *
          PROGRAMME_LINE_HEIGHT +
        spacing.attendanceBottom
  const heights = units.map((unit, index) => unitHeight(unit, index, size, measurer, timezone, columns))
  const pages = countPages(heights, page - mastheadHeight() - attendance, page)
  const fits = units.every(unit => wordsFit(unit, size, measurer, columns)) && heights.every(height => height <= page)
  return { size, columns, pages, fits, keepWhole: heights.map(height => height <= page) }
}

/** The programme's text size and columns: the largest size, from 12 to 9pt, on the fewest pages. */
// When no size fits (a word wider than its column, a meeting taller than a page), the smallest is printed, as the tables do.
export function fitProgrammeSheet(input: ProgrammeFitInput): ProgrammeFit {
  const plans = AUTO_FIT_SIZES.map(size => planAt(input, size))
  if (!plans.some(plan => plan.fits)) return planAt(input, Math.min(...AUTO_FIT_SIZES))
  const size = fewestPagesSize(current => {
    const plan = planAt(input, current)
    return plan.fits ? plan.pages : plan.pages + 1000
  }, AUTO_FIT_SIZES)
  return planAt(input, size)
}
