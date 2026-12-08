import { countPages, fewestPagesSize } from '~/features/display-board/model/sheet-fit'
import {
  AUTO_FIT_SIZES,
  mastheadHeight,
  type SheetOrientation,
  sheetContentBox,
} from '~/features/display-board/model/sheet-page'
import {
  lineCount,
  runsWidth,
  type TextMeasurer,
  type TextRun,
  widestWord,
} from '~/features/display-board/model/sheet-text'
import {
  TABLE_COLUMNS_PER_PRINTED_TABLE,
  type TablePlan,
  type TableRow,
} from '~/features/display-board/model/table-sheet'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// How the printed « Tableau de rotation » fits its page. Its text takes the largest size, from 12pt down to 9pt, that
// keeps the table on the fewest pages with every word inside its column. The sheet is A4 portrait; it turns landscape
// only when no portrait layout keeps every word inside its column. The first column is as wide as its longest period
// needs (within a third of the page). Every row is measured with the font react-pdf sets it in, and a row never breaks
// across pages. The numbers below are the ones TableDocument draws with, so the two agree.

export const TABLE_LINE_HEIGHT = 1.2
/**
 * The slack a row keeps under its text, in points: a row drawn at exactly its text's height clips a wrapped cell's last
 * line on paper, so each row keeps this much room. Rows take no padding of their own, as a cell must keep the whole row.
 */
export const TABLE_ROW_SLACK = 1.5
/** Above and below the header's text, in points, with the header band's fill. */
export const TABLE_HEAD_PADDING = 3
/** Right of each cell's text; the left is half of it. */
export const TABLE_CELL_PADDING = 5
export const TABLE_CELL_LEFT = TABLE_CELL_PADDING / 2
/** What a cell's text does not get of its column: the padding on both sides. */
export const TABLE_TEXT_INSET = TABLE_CELL_LEFT + TABLE_CELL_PADDING
/**
 * Kept free on top of the padding: react-pdf rounds a line's width, and a line measured to fit by a hair wraps on paper,
 * where a row of fixed height would clip the wrapped line. Measured text keeps this much room to spare.
 */
export const TABLE_TEXT_SAFETY = 3
/** The narrowest and widest the first column may be; wider periods wrap inside the widest. */
export const TABLE_LABEL_MIN = 56
export const TABLE_LABEL_SHARE = 0.3
/** The gap between two tables printed side by side. */
export const TABLE_SEGMENT_GAP = 16
/** The text block's size and the gap above it, which print under the table. */
export const TABLE_TEXT_SIZE = 9
export const TABLE_TEXT_GAP = 4

/**
 * How a table is set on the page: its size and orientation, its tables side by side (column positions), its first
 * column's width, and the height of its head and of each row. The heights are fixed when drawn, so the page count is the
 * one measured.
 */
export interface TableLayout {
  size: number
  orientation: SheetOrientation
  segments: number[][]
  labelWidth: number
  head: number
  rows: number[]
}

/** The width of a text inside a column of `columnWidth`, kept clear of the padding and the safety room. */
export function textRoomIn(columnWidth: number): number {
  return columnWidth - TABLE_TEXT_INSET - TABLE_TEXT_SAFETY
}

/** Column positions, one table or two side by side when there are more columns than a printed table holds. */
export function tableSegments(count: number): number[][] {
  const all = Array.from({ length: count }, (_, index) => index)
  if (count <= TABLE_COLUMNS_PER_PRINTED_TABLE) return [all]
  const half = Math.ceil(count / 2)
  return [all.slice(0, half), all.slice(half)]
}

/** The head's text, in capitals: react-pdf does not capitalise for us, so the words are capitalised here. */
export function headText(text: string): string {
  return sanitizeText(text).toLocaleUpperCase('fr')
}

/** The head's first column: « Week-end » for weekends, « Semaine » for weeks. */
export function headLabelOf(plan: TablePlan): string {
  return headText(plan.rowHead === 'weekend' ? 'Week-end' : 'Semaine')
}

/** The width of one table of the page, when the page holds `segments` of them side by side. */
function segmentWidth(orientation: SheetOrientation, segments: number): number {
  const { width } = sheetContentBox(orientation)
  return (width - (segments - 1) * TABLE_SEGMENT_GAP) / segments
}

/**
 * The first column's width at `size`: its widest period or the head, plus the inset and the safety room twice (the
 * measured room takes one safety off the column, so the widest period keeps one safety to spare inside it), within
 * its bounds.
 */
export function labelWidthAt(
  plan: TablePlan,
  measurer: TextMeasurer,
  size: number,
  orientation: SheetOrientation,
): number {
  const { width } = sheetContentBox(orientation)
  const texts = [headLabelOf(plan), ...plan.rows.map(row => sanitizeText(row.label))]
  const widest = Math.max(...texts.map(text => runsWidth([{ text, weight: 'bold' }], measurer, size)))
  const needed = widest + TABLE_TEXT_INSET + 2 * TABLE_TEXT_SAFETY
  return Math.min(Math.max(needed, TABLE_LABEL_MIN), width * TABLE_LABEL_SHARE)
}

function lines(runs: TextRun[], measurer: TextMeasurer, size: number, width: number): number {
  return lineCount(runs, measurer, size, width)
}

/** The height of a head: its text's lines and the padding above and below them. */
function heightOf(linesCount: number, size: number, padding: number): number {
  return linesCount * size * TABLE_LINE_HEIGHT + 2 * padding
}

/** The runs of one cell: its text, and the markers of the row when this is the cell they print beside. */
function cellRuns(row: TableRow, index: number): TextRun[] {
  const cell = row.cells[index]
  const text = cell?.text ?? '—'
  const markerAt = row.cells.findIndex(each => each.text != null)
  const markers =
    index === markerAt ? row.markers.map(marker => ({ text: `  ${marker}`, weight: 'bold' as const })) : []
  return [{ text: sanitizeText(text), weight: 'regular' as const }, ...markers]
}

/** The height of one body row: its tallest cell, its label included. */
function rowHeight(
  row: TableRow,
  columns: number,
  measurer: TextMeasurer,
  size: number,
  labelWidth: number,
  cellWidth: number,
): number {
  let tallest = lines([{ text: sanitizeText(row.label), weight: 'bold' }], measurer, size, textRoomIn(labelWidth))
  for (let index = 0; index < columns; index += 1) {
    tallest = Math.max(tallest, lines(cellRuns(row, index), measurer, size, textRoomIn(cellWidth)))
  }
  return tallest * size * TABLE_LINE_HEIGHT + TABLE_ROW_SLACK
}

/** The height of the header row: its tallest label, in capitals. */
function headHeight(
  plan: TablePlan,
  measurer: TextMeasurer,
  size: number,
  labelWidth: number,
  cellWidth: number,
): number {
  const tallest = [
    lines([{ text: headLabelOf(plan), weight: 'bold' }], measurer, size, textRoomIn(labelWidth)),
    ...plan.columns.map(column =>
      lines([{ text: headText(column.label), weight: 'bold' }], measurer, size, textRoomIn(cellWidth)),
    ),
  ].reduce((most, count) => Math.max(most, count), 1)
  return heightOf(tallest, size, TABLE_HEAD_PADDING)
}

/** The height of the text block under the table, set at its own size, or 0 when there is none. */
export function textBlockHeight(plan: TablePlan, measurer: TextMeasurer, width: number): number {
  if (plan.text.length === 0) return 0
  const height = plan.text.reduce((total, block) => {
    const paragraphs = block.kind === 'list' ? block.items : [block.text]
    const count = paragraphs.reduce(
      (sum, paragraph) =>
        sum + lines([{ text: sanitizeText(paragraph), weight: 'regular' }], measurer, TABLE_TEXT_SIZE, width),
      0,
    )
    return total + count * TABLE_TEXT_SIZE * TABLE_LINE_HEIGHT + TABLE_TEXT_GAP
  }, 0)
  return height + TABLE_TEXT_GAP
}

/** The width of each data column in the widest segment, the first column taken out first. */
function cellWidthOf(orientation: SheetOrientation, segments: number, columns: number, labelWidth: number): number {
  const widest = Math.max(1, Math.ceil(columns / segments))
  return (segmentWidth(orientation, segments) - labelWidth) / widest
}

/** Whether every word of the table (its head, its labels, its cells) is narrower than its column at `size`. */
function wordsFit(
  plan: TablePlan,
  measurer: TextMeasurer,
  size: number,
  labelWidth: number,
  cellWidth: number,
): boolean {
  const room = textRoomIn(cellWidth)
  const labelRoom = textRoomIn(labelWidth)
  const labels = [headLabelOf(plan), ...plan.rows.map(row => sanitizeText(row.label))]
  if (labels.some(text => widestWord([{ text, weight: 'bold' }], measurer, size) > labelRoom)) return false
  const heads = plan.columns.map(column => headText(column.label))
  if (heads.some(text => widestWord([{ text, weight: 'bold' }], measurer, size) > room)) return false
  return plan.rows.every(row =>
    row.cells.every(cell => {
      if (cell.text == null) return true
      return widestWord([{ text: sanitizeText(cell.text), weight: 'regular' }], measurer, size) <= room
    }),
  )
}

/** The layout at `size`: its widths and heights, the pages it takes, and whether every word fits its column. */
function layoutAt(
  plan: TablePlan,
  measurer: TextMeasurer,
  size: number,
  segments: number[][],
  orientation: SheetOrientation,
): TableLayout & { pages: number; fits: boolean } {
  const { width, height } = sheetContentBox(orientation)
  const labelWidth = labelWidthAt(plan, measurer, size, orientation)
  const cellWidth = cellWidthOf(orientation, segments.length, plan.columns.length, labelWidth)
  const head = headHeight(plan, measurer, size, labelWidth, cellWidth)
  const rows = plan.rows.map(row => rowHeight(row, plan.columns.length, measurer, size, labelWidth, cellWidth))
  const text = textBlockHeight(plan, measurer, width)
  const pages = countPages([...rows, ...(text > 0 ? [text] : [])], height - mastheadHeight() - head, height - head)
  return {
    size,
    orientation,
    segments,
    labelWidth,
    head,
    rows,
    pages,
    fits: wordsFit(plan, measurer, size, labelWidth, cellWidth),
  }
}

/** The best size for one set of segments on one orientation: the largest that keeps the table on the fewest pages. */
function bestFor(
  plan: TablePlan,
  measurer: TextMeasurer,
  segments: number[][],
  orientation: SheetOrientation,
): TableLayout & { fits: boolean } {
  const fitting = (size: number) => layoutAt(plan, measurer, size, segments, orientation)
  const size = fewestPagesSize(current => {
    const { pages, fits } = fitting(current)
    return fits ? pages : pages + 1000
  }, AUTO_FIT_SIZES)
  const { pages: _pages, ...layout } = fitting(size)
  return layout
}

/**
 * The layout of a printed table. On A4 portrait first: one table, as large as its words and pages allow, or two tables
 * side by side for more than eight columns when that lets the text be larger. A landscape sheet is taken only when no
 * portrait layout keeps every word inside its column. When nothing fits every word, the portrait table is printed at the
 * smallest size, its words as wide as they can be made.
 */
export function fitTableSheet(plan: TablePlan, measurer: TextMeasurer): TableLayout {
  const count = plan.columns.length
  const one = Array.from({ length: count }, (_, index) => index)
  for (const orientation of ['portrait', 'landscape'] as const) {
    const candidates = [bestFor(plan, measurer, [one], orientation)]
    if (count > TABLE_COLUMNS_PER_PRINTED_TABLE) {
      candidates.push(bestFor(plan, measurer, tableSegments(count), orientation))
    }
    const best = candidates
      .filter(candidate => candidate.fits)
      .reduce<(TableLayout & { fits: boolean }) | undefined>(
        (most, candidate) => (most == null || candidate.size > most.size ? candidate : most),
        undefined,
      )
    if (best != null) return best
  }
  const smallest = Math.min(...AUTO_FIT_SIZES)
  const { pages: _pages, fits: _fits, ...layout } = layoutAt(plan, measurer, smallest, [one], 'portrait')
  return layout
}
