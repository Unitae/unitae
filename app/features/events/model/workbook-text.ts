// The workbook's pages as lines of text, column by column. Its PDF draws each word in kerned pieces and each accent
// as a glyph of its own above the letter (« ´E » for « É »), and lays its weekly page out in two columns: this puts the
// words, the accents and the columns back together before anything is parsed. Pure.

import { layoutRows, type PdfPageLayout, type PdfTextBox } from '~/shared/utils/pdf-layout'

/** One line of one column: its text and where it starts, in points from the page's bottom-left corner. */
export interface WorkbookLine {
  text: string
  x: number
  y: number
  /** Its letters' height: headings are taller than body text. */
  size: number
}

/** A page's lines, its left column then its right one, each top to bottom. */
export interface WorkbookPageText {
  left: WorkbookLine[]
  right: WorkbookLine[]
}

// The spacing accents the workbook draws as glyphs of their own, and the combining marks they stand for.
// (A Map: the accents are not identifiers.)
const ACCENTS = new Map([
  ['´', '\u0301'],
  ['`', '\u0300'],
  ['ˆ', '\u0302'],
  ['¨', '\u0308'],
  ['˜', '\u0303'],
  ['˘', '\u0306'],
  ['˚', '\u030A'],
  ['¸', '\u0327'],
])
const CEDILLA = '¸'

const LIGATURES = new Map([
  ['ﬀ', 'ff'],
  ['ﬁ', 'fi'],
  ['ﬂ', 'fl'],
  ['ﬃ', 'ffi'],
  ['ﬄ', 'ffl'],
])
const LIGATURE = /[ﬀﬁﬂﬃﬄ]/g
const TRAILING_SPACE = /\s+$/
const WHITESPACE = /\s/
/** Accented words that stand alone (French and Portuguese): « à », « où », « é », « és », « às ». */
const ACCENTED_WORD = /^(à|às|où|é|és)([\s,.;:?!]|$)/iu
/** A cedilla left in the text before its c (some PDFs draw it first), with the space it held: back on the c. */
const INLINE_CEDILLA = /\s?¸\s?([cC])/g
const DOTLESS_I_ACCENTED = /ı([\u0300-\u036f])/g
/** Icons drawn as control or private-use characters (the section headings' pictogram): not text. */
const NOT_TEXT = /[\p{Cc}\p{Co}]/gu

/** Two pieces closer than this (a share of the letters' height) are one word: the PDF kerns words into pieces. */
const WORD_GAP = 0.15
/** Pieces further apart than this (letters' heights) belong to two columns, or to a heading and its page number. */
const COLUMN_GAP = 2
/** An accent sits this far (letters' heights) above its letter's baseline, at most. */
const ACCENT_REACH = 1.2

const isAccent = (box: PdfTextBox) => box.text.trim().length === 1 && ACCENTS.has(box.text.trim())

/** A box with the accents that belong to it, as `[index of the letter, combining mark]`. */
interface Piece {
  box: PdfTextBox
  marks: [number, string][]
}

/** The letter of `box` under the point `x`, from the box's width shared out evenly between its letters. */
function letterAt(box: PdfTextBox, x: number): number {
  const letters = [...box.text]
  const share = box.width / Math.max(letters.length, 1)
  return Math.min(letters.length - 1, Math.max(0, Math.floor((x - box.x) / share)))
}

/**
 * The piece an accent belongs to: the one under it (an acute or a grave rides above its letter, a little higher than
 * the line's top), or for a cedilla the piece just before it on the same line.
 */
/** A cedilla's piece: the one just before it on its line; it is drawn over its c's right half or just past it. */
function cedillaOwner(accent: PdfTextBox, pieces: Piece[]): { piece: Piece; letter: number } | null {
  const before = pieces
    .filter(({ box }) => Math.abs(box.y - accent.y) <= box.height / 2 && box.x <= accent.x + 0.5)
    .sort((a, b) => b.box.x + b.box.width - (a.box.x + a.box.width))[0]
  return before ? { piece: before, letter: letterAt(before.box, accent.x - 0.5) } : null
}

function ownerOf(accent: PdfTextBox, pieces: Piece[]): { piece: Piece; letter: number } | null {
  if (accent.text.trim() === CEDILLA) return cedillaOwner(accent, pieces)
  const centre = accent.x + accent.width / 2
  let best: { piece: Piece; rise: number; letter: number } | null = null
  for (const piece of pieces) {
    const { box } = piece
    if (centre < box.x - 0.5 || centre > box.x + box.width + 0.5) continue
    const rise = accent.y - box.y
    if (rise < 0 || rise > box.height * ACCENT_REACH) continue
    // Some PDFs leave a space where an accent was cut out of a word: an accent never rides a space.
    const letter = letterAt(box, centre)
    if (WHITESPACE.test([...box.text][letter] ?? ' ')) continue
    if (best == null || rise < best.rise) best = { piece, rise, letter }
  }
  return best ? { piece: best.piece, letter: best.letter } : null
}

function textOf(piece: Piece): string {
  const letters = [...piece.box.text]
  for (const [index, mark] of piece.marks) letters[index] = `${letters[index] ?? ''}${mark}`
  return (
    letters
      .join('')
      // An accent on an i is drawn over a dotless one (« ı̈ »), which has no precomposed form: back to an i.
      .replace(DOTLESS_I_ACCENTED, 'i$1')
      .normalize('NFC')
      .replace(LIGATURE, ligature => LIGATURES.get(ligature) ?? ligature)
  )
}

/** One row's pieces as its column runs: split where a gap is wider than a column's gutter. */
function runsOf(row: Piece[]): Piece[][] {
  const runs: Piece[][] = []
  let end = Number.NEGATIVE_INFINITY
  for (const piece of row) {
    const run = runs.at(-1)
    if (run == null || piece.box.x - end > piece.box.height * COLUMN_GAP) runs.push([piece])
    else run.push(piece)
    end = Math.max(end, piece.box.x + piece.box.width)
  }
  return runs
}

function lineOfRun(run: Piece[]): WorkbookLine {
  let text = ''
  let end: number | null = null
  run.forEach((piece, index) => {
    if (end != null && piece.box.x - end > piece.box.height * WORD_GAP) text += ' '
    let own = textOf(piece)
    // A piece ending in a space the next piece starts inside: some PDFs cut a word where an accented letter starts
    // (« p » + « érolas »), leaving a space. Before an accented word of its own (« Como é que », « enquanto és »)
    // the space is real: the positions cannot tell them apart, the words can.
    const next = run[index + 1]
    if (
      next &&
      TRAILING_SPACE.test(own) &&
      next.box.x < piece.box.x + piece.box.width &&
      !ACCENTED_WORD.test(textOf(next))
    )
      own = own.replace(TRAILING_SPACE, '')
    text += own
    end = piece.box.x + piece.box.width
  })
  const first = run[0]?.box
  return {
    text: text
      .replace(INLINE_CEDILLA, (_, letter: string) => `${letter}\u0327`.normalize('NFC'))
      .replace(/\s+/g, ' ')
      .trim(),
    x: first?.x ?? 0,
    y: first?.y ?? 0,
    size: Math.max(...run.map(piece => piece.box.height)),
  }
}

/** One page's text, the two columns apart: a line starting left of the page's middle is in the left column. */
export function workbookPageText(page: PdfPageLayout): WorkbookPageText {
  const pieces: Piece[] = page.boxes
    .filter(box => !isAccent(box) && box.text.replace(NOT_TEXT, '').trim() !== '')
    .map(box => ({ box: { ...box, text: box.text.replace(NOT_TEXT, '') }, marks: [] }))
  for (const accent of page.boxes.filter(isAccent)) {
    const owner = ownerOf(accent, pieces)
    const mark = ACCENTS.get(accent.text.trim())
    if (owner && mark) owner.piece.marks.push([owner.letter, mark])
  }
  const byBox = new Map(pieces.map(piece => [piece.box, piece]))
  const left: WorkbookLine[] = []
  const right: WorkbookLine[] = []
  for (const row of layoutRows(pieces.map(piece => piece.box))) {
    const rowPieces = row.map(box => byBox.get(box)).filter((piece): piece is Piece => piece != null)
    for (const run of runsOf(rowPieces)) {
      const line = lineOfRun(run)
      if (line.text === '') continue
      ;(line.x < page.width / 2 ? left : right).push(line)
    }
  }
  return { left, right }
}
