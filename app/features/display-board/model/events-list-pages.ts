import {
  compactLineOf,
  compactNamesHeadings,
  type EventsListShape,
  groupRowsOf,
} from '~/features/display-board/model/events-list-shape'
import type { EventsListRow, EventsListTextBlock } from '~/features/display-board/model/events-list-sheet'
import { fewestPagesSize } from '~/features/display-board/model/sheet-fit'
import { AUTO_FIT_SIZES, mastheadHeight, SAFE_FILL, sheetContentBox } from '~/features/display-board/model/sheet-page'
import { lineCount, type TextMeasurer, type TextRun } from '~/features/display-board/model/sheet-text'

// The printed « Liste d’évènements », planned page by page so the sheet prints exactly what is measured here. Each
// text size from 12 to 9 pt is laid out, and the largest size that takes the fewest pages wins. An entry is never
// split over a page or a column, and a heading that opens a column after a break says « (suite) ».

export type EventsListDateBlock = 'below' | 'left'

/** One entry as paper sets it: its dates in bold, then its values, the « · » lines of a compact list among them. */
export interface SheetUnit {
  dates: string[]
  values: string[]
  /** The heights the planner measured: the dates, the values and the gap after the entry. */
  datesH: number
  valuesH: number
  gap: number
}

/** A placed entry, with the heading it carries when it opens its group on this column (« … (suite) » when it continues). */
export interface SheetEntry {
  head: string | null
  unit: SheetUnit
}

export interface SheetPage {
  /** The first page carries the masthead, so it has less room. */
  first: boolean
  columns: SheetEntry[][]
  /** The text block, printed under the columns of its page. */
  text: EventsListTextBlock[]
}

export interface EventsListSheetPlan {
  /** The text size of the sheet, in points: 12 at most, 9 at least. */
  size: number
  columnCount: 1 | 2
  pages: SheetPage[]
}

export interface EventsListFitInput {
  /** The printable rows: those for everyone. */
  rows: EventsListRow[]
  shape: EventsListShape
  dateBlock: EventsListDateBlock
  text: EventsListTextBlock[]
  measurer: TextMeasurer
  /** The heading of a group that continues on the next column or page, from its heading. */
  continued: (heading: string) => string
}

const LEADING = 1.3
export const HEAD_GAP = 8
/** The space above a month heading of the compact list, after the entries before it. */
export const HEAD_TOP = 5
export const ENTRY_GAP = 10
export const LINE_GAP = 1
export const VALUE_GAP = 2
export const DATE_BLOCK_WIDTH = 150
export const DATE_GAP = 14
export const COLUMN_GAP = 22
const PARAGRAPH_GAP = 4
const LIST_INDENT = 12
const PAGE = sheetContentBox('portrait')

interface Flow {
  size: number
  measurer: TextMeasurer
  columnWidth: number
  headWidth: number
}

interface FlowGroup {
  headLabel: string
  continuedLabel: string
  headH: number
  continuedH: number
  units: SheetUnit[]
}

/** The height of `text` set at `size` in `width`, line by line. */
function heightOfText(text: string, weight: TextRun['weight'], size: number, width: number, measurer: TextMeasurer) {
  return lineCount([{ text, weight }], measurer, size, width) * size * LEADING
}

function capacityOf(first: boolean): number {
  return (first ? PAGE.height - mastheadHeight() : PAGE.height) * SAFE_FILL
}

function textHeight(blocks: EventsListTextBlock[], size: number, measurer: TextMeasurer): number {
  return blocks.reduce((total, block) => {
    if (block.kind === 'paragraph') {
      return total + heightOfText(block.text, 'regular', size, PAGE.width, measurer) + PARAGRAPH_GAP
    }
    const items = block.items.reduce(
      (sum, item) => sum + heightOfText(item, 'regular', size, PAGE.width - LIST_INDENT, measurer) + LINE_GAP,
      0,
    )
    return total + items + PARAGRAPH_GAP
  }, 0)
}

/** An entry measured in the width its column gives it. */
function unitOf(
  dates: string[],
  values: string[],
  gap: number,
  dateBlock: EventsListDateBlock,
  flowing: Flow,
): SheetUnit {
  const { size, measurer, columnWidth } = flowing
  const dateWidth = dateBlock === 'left' && dates.length > 0 ? DATE_BLOCK_WIDTH : columnWidth
  const valueWidth = dateBlock === 'left' && dates.length > 0 ? columnWidth - DATE_BLOCK_WIDTH - DATE_GAP : columnWidth
  const datesH = dates.reduce((sum, date) => sum + heightOfText(date, 'bold', size, dateWidth, measurer) + VALUE_GAP, 0)
  const valuesH = values.reduce(
    (sum, value) => sum + heightOfText(value, 'regular', size, valueWidth, measurer) + VALUE_GAP,
    0,
  )
  return { dates, values, datesH, valuesH, gap }
}

/** The height an entry takes on its column once its heading (of `headH`, 0 when it carries none) is counted. */
function costOf(unit: SheetUnit, headH: number, dateBlock: EventsListDateBlock): number {
  if (dateBlock === 'left' && unit.dates.length > 0) return Math.max(unit.datesH, headH + unit.valuesH) + unit.gap
  return headH + unit.datesH + unit.valuesH + unit.gap
}

/** Where the next entry goes: the column in hand, its room, and the pages opened so far. */
class ColumnCursor {
  readonly pages: SheetPage[] = []
  private column = 0
  private room = 0
  private used: number[]
  private page: SheetPage

  constructor(
    private readonly columns: 1 | 2,
    private readonly text: EventsListTextBlock[],
    private readonly size: number,
    private readonly measurer: TextMeasurer,
  ) {
    this.used = Array.from({ length: columns }, () => 0)
    this.page = this.openPage()
  }

  /** Whether an entry of `cost` fits the column in hand, or the column is still empty (an entry is never split). */
  fits(cost: number): boolean {
    return cost <= this.room || (this.used[this.column] ?? 0) === 0
  }

  /** Moves to the next column, or to a new page after the last one. */
  nextColumn() {
    this.column += 1
    if (this.column < this.columns) {
      this.room = capacityOf(this.pages.length === 1)
      return
    }
    this.column = 0
    this.page = this.openPage()
  }

  put(entry: SheetEntry, cost: number) {
    this.page.columns[this.column]?.push(entry)
    this.used[this.column] = (this.used[this.column] ?? 0) + cost
    this.room -= cost
  }

  /** The text prints under the last page's columns, or on a page of its own when it does not fit there. */
  finish(): SheetPage[] {
    if (this.text.length > 0) {
      const height = textHeight(this.text, this.size, this.measurer)
      if (Math.max(0, ...this.used) + height > capacityOf(this.pages.length === 1)) this.page = this.openPage()
      this.page.text = this.text
    }
    return this.pages
  }

  private openPage(): SheetPage {
    const page: SheetPage = {
      first: this.pages.length === 0,
      columns: Array.from({ length: this.columns }, () => []),
      text: [],
    }
    this.pages.push(page)
    this.used = Array.from({ length: this.columns }, () => 0)
    this.room = capacityOf(this.pages.length === 1)
    return page
  }
}

/** Places the groups over the columns and pages: an entry whole, its heading with it, the text under the last page. */
function flow(
  groups: FlowGroup[],
  columns: 1 | 2,
  dateBlock: EventsListDateBlock,
  text: EventsListTextBlock[],
  flowing: Flow,
): SheetPage[] {
  const cursor = new ColumnCursor(columns, text, flowing.size, flowing.measurer)
  for (const group of groups) {
    let started = false
    let headOnColumn = false
    for (const unit of group.units) {
      const headCost = () => (headOnColumn ? 0 : started ? group.continuedH : group.headH)
      if (!cursor.fits(costOf(unit, headCost(), dateBlock))) {
        cursor.nextColumn()
        headOnColumn = false
      }
      const head = headOnColumn ? null : started ? group.continuedLabel : group.headLabel
      cursor.put({ head, unit }, costOf(unit, headCost(), dateBlock))
      headOnColumn = true
      started = true
    }
  }
  return cursor.finish()
}

/** The groups of the plan at one size, one column width: their headings measured, their entries measured. */
function groupsAt(input: EventsListFitInput, flowing: Flow): FlowGroup[] {
  const isHeadings = input.shape === 'headings'
  const headSize = flowing.size + (isHeadings ? 2 : 1)
  // A compact list's month heading has room above it, after the entries before it.
  const headTop = isHeadings ? 0 : HEAD_TOP
  const headH = (label: string) =>
    heightOfText(label, 'bold', headSize, flowing.headWidth, flowing.measurer) + HEAD_GAP + headTop
  const withHeadings = compactNamesHeadings(input.rows)

  return groupRowsOf(input.rows, input.shape).map(group => {
    const label = group.heading
    const continued = input.continued(label)
    let units: SheetUnit[]
    if (isHeadings) {
      const shared = group.sharedValues
      units = group.rows.map((row, index) => {
        // Shared values print once: under the dates, or beside the first date in a date block.
        const beside = shared && input.dateBlock === 'left' ? (index === 0 ? shared : []) : shared ? [] : row.values
        return unitOf([row.date], beside, ENTRY_GAP, input.dateBlock, flowing)
      })
      if (shared && input.dateBlock === 'below') units.push(unitOf([], shared, ENTRY_GAP, 'below', flowing))
    } else {
      units = group.rows.map(row => unitOf([], [compactLineOf(row, withHeadings)], LINE_GAP, 'below', flowing))
    }
    return {
      headLabel: label,
      continuedLabel: continued,
      headH: headH(label),
      continuedH: headH(continued),
      units,
    }
  })
}

/** The plan of one size and one column count. */
function layoutAt(input: EventsListFitInput, size: number, columns: 1 | 2): SheetPage[] {
  const isHeadings = input.shape === 'headings'
  const columnWidth = columns === 2 ? (PAGE.width - COLUMN_GAP) / 2 : PAGE.width
  const dateBlock = isHeadings ? input.dateBlock : 'below'
  const headWidth = dateBlock === 'left' ? columnWidth - DATE_BLOCK_WIDTH - DATE_GAP : columnWidth
  const flowing: Flow = { size, measurer: input.measurer, columnWidth, headWidth }
  const groups = groupsAt(input, flowing)
  return flow(groups, columns, dateBlock, input.text, flowing)
}

/** Lays the list out at the largest text size on the fewest pages; a compact list takes two columns only when that helps. */
export function fitEventsListSheet(input: EventsListFitInput): EventsListSheetPlan {
  const columnChoices: (1 | 2)[] = input.shape === 'compact' ? [1, 2] : [1]
  const pagesAt = (size: number) => Math.min(...columnChoices.map(columns => layoutAt(input, size, columns).length))
  const size = fewestPagesSize(pagesAt, AUTO_FIT_SIZES)
  const columnCount = columnChoices.reduce((best, columns) =>
    layoutAt(input, size, columns).length < layoutAt(input, size, best).length ? columns : best,
  )
  return { size, columnCount, pages: layoutAt(input, size, columnCount) }
}
