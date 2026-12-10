// A PDF page as positioned text and drawn shapes, read with pdf.js in the browser or in Node. The readers of received
// documents (the external speakers lists) work on this layout rather than on running text, so a table's rows, a
// page's columns and a card's block can be told apart. Pure apart from the pdf.js document it is given.

/** One piece of text as pdf.js gives it: its left edge and baseline in points from the page's bottom-left corner. */
export interface PdfTextBox {
  text: string
  x: number
  y: number
  width: number
  height: number
  /** pdf.js' name for the font within the document: two boxes in the same font share it. */
  font: string
}

/** The bounding box of one drawn path: a table rule, an underline, a filled card, in page coordinates. */
export interface PdfShape {
  x: number
  y: number
  width: number
  height: number
}

export interface PdfPageLayout {
  width: number
  height: number
  boxes: PdfTextBox[]
  shapes: PdfShape[]
  /** Pictures painted on the page: a page with none and no text is blank, not scanned. */
  images?: number
}

type Matrix = [number, number, number, number, number, number]

interface TextItemLike {
  str?: string
  transform?: number[]
  width?: number
  height?: number
  fontName?: string
}

/** What is used of a pdf.js document, so the browser build and Node's legacy build both fit. */
export interface PdfDocumentLike {
  numPages: number
  getPage(pageNumber: number): Promise<{
    view: number[]
    getTextContent(): Promise<{ items: unknown[] }>
    getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>
  }>
}

/** The pdf.js operator codes the shapes are read from (`pdfjs.OPS`). */
export interface PdfOps {
  save: number
  restore: number
  transform: number
  constructPath: number
  paintFormXObjectBegin: number
  paintFormXObjectEnd: number
  paintImageXObject?: number
  paintImageXObjectRepeat?: number
  paintInlineImageXObject?: number
  paintInlineImageXObjectGroup?: number
  paintImageMaskXObject?: number
  paintImageMaskXObjectRepeat?: number
  paintImageMaskXObjectGroup?: number
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
const round = (value: number) => Math.round(value * 100) / 100

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

function isMatrix(value: unknown): value is Matrix {
  return Array.isArray(value) && value.length === 6 && value.every(each => typeof each === 'number')
}

/** A path's box carried to the page, or null when it says nothing of the layout (a page-sized background). */
function pathBox(ctm: Matrix, box: ArrayLike<number> | undefined, page: PdfShape): PdfShape | null {
  if (box == null || box.length !== 4) return null
  const [ax, ay] = apply(ctm, box[0] ?? 0, box[1] ?? 0)
  const [bx, by] = apply(ctm, box[2] ?? 0, box[3] ?? 0)
  const shape = { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) }
  if (!Number.isFinite(shape.x + shape.y + shape.width + shape.height)) return null
  if (shape.width >= page.width * 0.95 && shape.height >= page.height * 0.95) return null
  return { x: round(shape.x), y: round(shape.y), width: round(shape.width), height: round(shape.height) }
}

/** The paths' boxes, carried from their user space to the page through the transforms in force when drawn. */
/** The pictures among the page's operators: a scan is one. */
function imagesOf(operators: { fnArray: number[] }, ops: PdfOps): number {
  const painters = [
    ops.paintImageXObject,
    ops.paintImageXObjectRepeat,
    ops.paintInlineImageXObject,
    ops.paintInlineImageXObjectGroup,
    ops.paintImageMaskXObject,
    ops.paintImageMaskXObjectRepeat,
    ops.paintImageMaskXObjectGroup,
  ]
  return operators.fnArray.filter(fn => painters.includes(fn)).length
}

function shapesOf(operators: { fnArray: number[]; argsArray: unknown[] }, ops: PdfOps, page: PdfShape): PdfShape[] {
  const shapes: PdfShape[] = []
  const stack: Matrix[] = []
  let ctm = IDENTITY
  operators.fnArray.forEach((fn, index) => {
    const args = (operators.argsArray[index] ?? []) as unknown[]
    switch (fn) {
      case ops.save:
        stack.push(ctm)
        break
      case ops.restore:
      case ops.paintFormXObjectEnd:
        ctm = stack.pop() ?? IDENTITY
        break
      case ops.transform:
        if (isMatrix(args)) ctm = multiply(ctm, args)
        break
      case ops.paintFormXObjectBegin:
        stack.push(ctm)
        if (isMatrix(args[0])) ctm = multiply(ctm, args[0])
        break
      case ops.constructPath: {
        const shape = pathBox(ctm, args[2] as ArrayLike<number> | undefined, page)
        if (shape) shapes.push(shape)
        break
      }
    }
  })
  return shapes
}

/**
 * Every page's text boxes and drawn shapes. A page whose drawing cannot be read keeps its text: the shapes only help.
 * A scanned PDF has no text layer and gives pages without boxes.
 */
export async function readPdfLayout(document: PdfDocumentLike, ops: PdfOps): Promise<PdfPageLayout[]> {
  const pages: PdfPageLayout[] = []
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    const [left = 0, bottom = 0, right = 0, top = 0] = page.view
    const size = { x: 0, y: 0, width: right - left, height: top - bottom }
    const content = await page.getTextContent()
    const boxes = (content.items as TextItemLike[]).flatMap(item =>
      typeof item.str === 'string' && item.str.trim() !== '' && item.transform
        ? [
            {
              text: item.str,
              x: round(item.transform[4] ?? 0),
              y: round(item.transform[5] ?? 0),
              width: round(item.width ?? 0),
              height: round(item.height ?? 0),
              font: item.fontName ?? '',
            },
          ]
        : [],
    )
    let shapes: PdfShape[] = []
    let images = 0
    try {
      const operators = await page.getOperatorList()
      shapes = shapesOf(operators, ops, size)
      images = imagesOf(operators, ops)
    } catch {
      shapes = []
    }
    pages.push({ width: round(size.width), height: round(size.height), boxes, shapes, images })
  }
  return pages
}

const LINE_TOLERANCE = 3
const CELL_GAP = 12

/** The boxes grouped by baseline, top to bottom, each row left to right. */
export function layoutRows(boxes: PdfTextBox[]): PdfTextBox[][] {
  const rows: { y: number; boxes: PdfTextBox[] }[] = []
  for (const box of boxes) {
    const row = rows.find(each => Math.abs(each.y - box.y) <= LINE_TOLERANCE)
    if (row) row.boxes.push(box)
    else rows.push({ y: box.y, boxes: [box] })
  }
  return rows.sort((a, b) => b.y - a.y).map(row => row.boxes.sort((a, b) => a.x - b.x))
}

/** One baseline's boxes joined left to right, a wide gap kept as a wider space. */
export function lineOf(boxes: PdfTextBox[]): string {
  let text = ''
  let end: number | null = null
  for (const box of boxes) {
    if (end != null) text += box.x - end > CELL_GAP ? '   ' : ' '
    text += box.text
    end = box.x + box.width
  }
  return text.trim()
}

/**
 * The text as lines, top to bottom, page after page: the boxes sharing a baseline are joined left to right, with a
 * wide gap between two of them kept as a wider space (a table's columns).
 */
export function layoutLines(pages: PdfPageLayout[]): string[] {
  return pages.flatMap(page => layoutRows(page.boxes).map(lineOf))
}

/** A path the size of a letter. */
const GLYPH_SIZE = 20
const GLYPH_MIN_HEIGHT = 2
/** A run of letter-sized paths this long, on a line without text, is a word drawn rather than written. */
const DRAWN_LINE_GLYPHS = 5
const DRAWN_LINES = 2

const isGlyph = (shape: PdfShape) =>
  shape.width <= GLYPH_SIZE && shape.height <= GLYPH_SIZE && shape.height > GLYPH_MIN_HEIGHT

/**
 * Whether part of the text is drawn as outlines — some printer drivers do so — and so cannot be read: lines of
 * letter-sized paths where no text box sits.
 */
export function hasDrawnText(pages: PdfPageLayout[]): boolean {
  let drawnLines = 0
  for (const page of pages) {
    const lines: { y: number; count: number }[] = []
    for (const shape of page.shapes.filter(isGlyph)) {
      const written = page.boxes.some(box => Math.abs(box.y - shape.y) <= LINE_TOLERANCE + box.height / 2)
      if (written) continue
      const line = lines.find(each => Math.abs(each.y - shape.y) <= LINE_TOLERANCE)
      if (line) line.count += 1
      else lines.push({ y: shape.y, count: 1 })
    }
    drawnLines += lines.filter(line => line.count >= DRAWN_LINE_GLYPHS).length
  }
  return drawnLines >= DRAWN_LINES
}
