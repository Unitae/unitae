import { countPages, fewestPagesSize } from '~/features/display-board/model/sheet-fit'
import { AUTO_FIT_SIZES, mastheadHeight, sheetContentBox } from '~/features/display-board/model/sheet-page'
import { lineCount, type TextMeasurer } from '~/features/display-board/model/sheet-text'
import type {
  WeekCellEntry,
  WeekDay,
  WeekGroupEntry,
  WeekPlan,
  WeekRuleEntry,
} from '~/features/display-board/model/week-agenda'

// Sizing the printed « Agenda hebdomadaire »: the text size is the largest that keeps the sheet on the fewest pages
// (fewestPagesSize over AUTO_FIT_SIZES). The page is measured from the same plan and measurer the sheet draws with.

/** The width of the day column, in points. */
export const WEEK_DAY_WIDTH = 74
/** The line height of the sheet's text, as a multiple of its size. */
export const WEEK_LINE = 1.3
/** The space between two entries of a cell, and the padding of a row. */
const ENTRY_GAP = 3
const ROW_PADDING = 8
const CELL_PADDING = 6
const BLOCK_GAP = 8

/** The lines of a sheet's text below the grid, each already written as printed (changes, legend, text block). */
export interface WeekSheetTail {
  changes: string[]
  legend: string[]
  text: string[]
}

/** The printable width of a cell of the grid, in points, for one of the four part columns. */
export function weekPartWidth(): number {
  const { width } = sheetContentBox('portrait')
  return (width - WEEK_DAY_WIDTH) / 4 - CELL_PADDING
}

function linesHeight(text: string, size: number, measurer: TextMeasurer, width: number, bold = false): number {
  const weight = bold ? 'bold' : 'regular'
  return lineCount([{ text, weight }], measurer, size, width) * size * WEEK_LINE
}

/** The height of a rule's cell entry: its title, time, answers, format and holders, as written on paper. */
function ruleEntryHeight(entry: WeekRuleEntry, size: number, measurer: TextMeasurer, width: number): number {
  const line = (text: string, bold = false) => linesHeight(text, size, measurer, width, bold)
  let height = entry.title ? line(entry.title, true) : 0
  if (entry.time) height += line(entry.time, true)
  for (const answer of entry.lines) height += line(answer)
  if (entry.format) height += line('■')
  for (const holder of entry.holders) {
    height += line(holder.label == null ? (holder.name ?? '—') : `${holder.label} : ${holder.name ?? '—'}`)
  }
  return height
}

/** The height of a « Par groupe » entry: its common detail, or each group's line when they differ. */
function groupEntryHeight(entry: WeekGroupEntry, size: number, measurer: TextMeasurer, width: number): number {
  const line = (text: string, bold = false) => linesHeight(text, size, measurer, width, bold)
  let height = entry.title ? line(entry.title, true) : 0
  height += line('PAR GROUPE', true)
  if (entry.common != null) {
    if (entry.common.time) height += line(entry.common.time)
    for (const answer of entry.common.lines) height += line(answer)
    return entry.common.format ? height + line('■') : height
  }
  for (const group of entry.groups) {
    height += line(`${group.name} · ${group.time ?? ''}`)
    for (const answer of group.lines) height += line(answer)
  }
  return height
}

function entryHeight(entry: WeekCellEntry, size: number, measurer: TextMeasurer, width: number): number {
  return entry.kind === 'rule'
    ? ruleEntryHeight(entry, size, measurer, width)
    : groupEntryHeight(entry, size, measurer, width)
}

/** The height of a cell's entries, with the gaps between them. */
function entriesHeight(entries: WeekCellEntry[], size: number, measurer: TextMeasurer, width: number): number {
  return entries.reduce(
    (height, entry, index) => height + (index > 0 ? ENTRY_GAP : 0) + entryHeight(entry, size, measurer, width),
    0,
  )
}

/** The rows of the grid, as the sheet draws them: a row for the untimed entries and one for the four part columns. */
function gridRows(plan: WeekPlan, size: number, measurer: TextMeasurer): number[] {
  const partWidth = weekPartWidth()
  const fullWidth = sheetContentBox('portrait').width - WEEK_DAY_WIDTH
  const rows: number[] = []
  const days: WeekDay[] = plan.days.filter(day => !(plan.weekendShared && day.weekDay === 0))
  for (const day of days) {
    if (day.untimed.length > 0) {
      rows.push(entriesHeight(day.untimed, size, measurer, fullWidth) + ROW_PADDING)
    }
    const timed = plan.parts.some(part => (day.parts[part]?.length ?? 0) > 0)
    if (day.untimed.length === 0 || timed) {
      const tallest = Math.max(
        linesHeight(String(day.weekDay), size, measurer, WEEK_DAY_WIDTH - CELL_PADDING),
        ...plan.parts.map(part => entriesHeight(day.parts[part] ?? [], size, measurer, partWidth)),
      )
      rows.push(tallest + ROW_PADDING)
    }
  }
  return rows
}

/** The pages the sheet takes at a text size: the masthead and the grid, then the changes, the legend and the text block. */
export function weekSheetPages(plan: WeekPlan, tail: WeekSheetTail, size: number, measurer: TextMeasurer): number {
  const fullWidth = sheetContentBox('portrait').width
  const { height } = sheetContentBox('portrait')
  const rows = gridRows(plan, size, measurer)
  const header = size * WEEK_LINE + ROW_PADDING
  const tailLines = [...tail.changes, ...tail.legend, ...tail.text].map(
    text => linesHeight(text, size, measurer, fullWidth) + BLOCK_GAP / 2,
  )
  const blocks = [header, ...rows, ...tailLines]
  const firstPage = height - mastheadHeight()
  return countPages(blocks, firstPage, height)
}

/** The largest text size of AUTO_FIT_SIZES that keeps the sheet on the fewest pages. */
export function fitWeekSheetSize(plan: WeekPlan, tail: WeekSheetTail, measurer: TextMeasurer): number {
  return fewestPagesSize(size => weekSheetPages(plan, tail, size, measurer), AUTO_FIT_SIZES)
}

/** The layout options of the week sheet, on paper and on screen: each shades or bands one part, never changes what it says. */
export interface WeekLayout {
  emptyCells: 'white' | 'grey'
  dayColumn: 'plain' | 'band'
  header: 'rule' | 'band'
}

/** The layout a stored appearance reads, each option at its default when it is missing or unknown. */
export function weekLayoutOf(options: Partial<Record<string, unknown>> | null | undefined): WeekLayout {
  return {
    emptyCells: options?.emptyCells === 'grey' ? 'grey' : 'white',
    dayColumn: options?.dayColumn === 'band' ? 'band' : 'plain',
    header: options?.header === 'band' ? 'band' : 'rule',
  }
}
