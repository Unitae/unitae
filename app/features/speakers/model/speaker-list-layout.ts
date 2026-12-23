import { layoutRows, lineOf, type PdfPageLayout, type PdfShape, type PdfTextBox } from '~/shared/utils/pdf-layout'
import { isRoleLine } from './speaker-list-contacts'
import { cellsOf, isPersonName, joinCutEmails, partsOf } from './speaker-list-line'

// Puts a received list's text in reading order from the page's geometry, before speaker-list-parse.ts reads it:
// a bordered table's row becomes one line, the speaker's name first, though Word centres each cell in height; cards
// set in two columns are read one column after the other. Anything else keeps the order of its baselines. Pure.

interface Row {
  boxes: PdfTextBox[]
  text: string
  /** A merged table row: never cut into columns. */
  whole: boolean
}

/** Thicker than a rule is a filled card; shorter, a dash or a glyph. */
const RULE_THICKNESS = 3
const RULE_LENGTH = 20
/** Word draws a row border one segment per cell; a single line this wide is a border too. Underlines are neither. */
const ROW_BORDER_SEGMENTS = 3
const WIDE_RULE = 300
const SAME_HEIGHT = 1.5
/** The narrowest white strip read as the gap between two columns. */
const GUTTER = 8

const toRow = (boxes: PdfTextBox[]): Row => ({ boxes, text: lineOf(boxes), whole: false })
const rowY = (row: Row) => row.boxes[0]?.y ?? 0
const hasContact = (text: string) => {
  const parts = partsOf(text)
  return parts.phones.length > 0 || parts.emails.length > 0
}
const startsWithPerson = (row: Row) => isPersonName(partsOf(cellsOf(row.text)[0] ?? '').name)

/** The heights of the table's row borders, top to bottom. */
function rowBorders(shapes: PdfShape[]): number[] {
  const groups: { y: number; count: number; widest: number }[] = []
  for (const shape of shapes) {
    if (shape.height > RULE_THICKNESS || shape.width < RULE_LENGTH) continue
    const group = groups.find(each => Math.abs(each.y - shape.y) <= SAME_HEIGHT)
    if (group) {
      group.count += 1
      group.widest = Math.max(group.widest, shape.width)
    } else groups.push({ y: shape.y, count: 1, widest: shape.width })
  }
  return groups
    .filter(group => group.count >= ROW_BORDER_SEGMENTS || group.widest >= WIDE_RULE)
    .map(group => group.y)
    .sort((a, b) => b - a)
}

/** A table row's lines as one: the speaker's line first, then the others top to bottom, cut e-mails joined. */
function mergeRow(band: Row[], speaker: Row): Row {
  const lines = joinCutEmails([speaker, ...band.filter(row => row !== speaker)].map(row => row.text))
  return { boxes: band.flatMap(row => row.boxes), text: lines.filter(line => line !== '').join('   '), whole: true }
}

/** Each band between two row borders that holds one speaker, with a contact and no role heading, read as one line. */
function mergeTableRows(rows: Row[], borders: number[]): Row[] {
  if (borders.length < 2) return rows
  const bandOf = (row: Row) =>
    borders.findIndex((upper, index) => {
      const lower = borders[index + 1]
      return lower != null && rowY(row) < upper && rowY(row) > lower
    })
  const result: Row[] = []
  let index = 0
  while (index < rows.length) {
    const band = bandOf(rows[index] as Row)
    let end = index + 1
    while (band !== -1 && end < rows.length && bandOf(rows[end] as Row) === band) end += 1
    const members = rows.slice(index, end)
    const speakers = members.filter(startsWithPerson)
    const merge =
      band !== -1 &&
      speakers.length === 1 &&
      members.some(row => hasContact(row.text)) &&
      !members.some(row => isRoleLine(row.text))
    result.push(...(merge ? [mergeRow(members, speakers[0] as Row)] : members))
    index = end
  }
  return result
}

type Interval = [number, number]

function freeIntervals(row: Row, left: number, right: number): Interval[] {
  const spans = row.boxes.map(box => [box.x, box.x + box.width] as Interval).sort((a, b) => a[0] - b[0])
  const free: Interval[] = []
  let cursor = left
  for (const [start, end] of spans) {
    if (start > cursor) free.push([cursor, start])
    cursor = Math.max(cursor, end)
  }
  if (right > cursor) free.push([cursor, right])
  return free
}

function intersect(a: Interval[], b: Interval[]): Interval[] {
  return a.flatMap(([aStart, aEnd]) =>
    b.flatMap(([bStart, bEnd]): Interval[] => {
      const start = Math.max(aStart, bStart)
      const end = Math.min(aEnd, bEnd)
      return end - start >= GUTTER ? [[start, end]] : []
    }),
  )
}

/** The white strips no row of the band crosses, with text on both sides. */
function gutters(band: Row[], width: number): Interval[] {
  const boxes = band.flatMap(row => row.boxes)
  const left = Math.min(...boxes.map(box => box.x))
  const right = Math.max(...boxes.map(box => box.x + box.width))
  return band
    .map(row => freeIntervals(row, 0, width))
    .reduce(intersect)
    .filter(([start, end]) => start > left && end < right)
}

function side(band: Row[], keep: (box: PdfTextBox) => boolean): Row[] {
  return band
    .map(row => row.boxes.filter(keep))
    .filter(boxes => boxes.length > 0)
    .map(toRow)
}

/** A column that holds whole people: a name, and a phone or an e-mail. */
const holdsPeople = (rows: Row[]) =>
  rows.some(row => isPersonName(partsOf(row.text).name)) && rows.some(row => hasContact(row.text))

/**
 * The band read column by column, when a gap cuts it into two sides that each hold whole people. Contacts side by
 * side under their roles are left as they are: the contact reader takes them by cell.
 */
function readBand(band: Row[], width: number): Row[] {
  if (band.length < 2 || band.some(row => isRoleLine(row.text))) return band
  for (const [start, end] of gutters(band, width)) {
    const middle = (start + end) / 2
    const leftSide = side(band, box => box.x + box.width <= middle)
    const rightSide = side(band, box => box.x >= middle)
    if (holdsPeople(leftSide) && holdsPeople(rightSide)) return [...leftSide, ...rightSide]
  }
  return band
}

/** Runs of rows that share a gap, each read by readBand; a merged row or a row across the page ends a run. */
function readColumns(rows: Row[], width: number): Row[] {
  const result: Row[] = []
  let band: Row[] = []
  for (const row of rows) {
    if (row.whole) {
      result.push(...readBand(band, width), row)
      band = []
    } else if (band.length === 0 || gutters([...band, row], width).length > 0) band.push(row)
    else {
      result.push(...readBand(band, width))
      band = [row]
    }
  }
  return [...result, ...readBand(band, width)]
}

/** The text of every page as lines, in reading order. */
export function arrangeSpeakerListLines(pages: PdfPageLayout[]): string[] {
  return pages.flatMap(page => {
    const rows = mergeTableRows(layoutRows(page.boxes).map(toRow), rowBorders(page.shapes))
    return readColumns(rows, page.width).map(row => row.text)
  })
}
