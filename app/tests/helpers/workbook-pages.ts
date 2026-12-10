// Invented workbook pages drawn the way the real PDF draws them: each word in kerned pieces, each accent as a glyph
// of its own above its letter (a cedilla beside it), « 1er » with a raised « er », the section headings behind a
// pictogram character, two columns. A reader that only copes with whole words would pass a simpler fixture and fail
// on the real file. The text is invented; only the workbook's fixed labels are its own.

import type { PdfPageLayout, PdfTextBox } from '~/shared/utils/pdf-layout'

export const PAGE = { width: 504, height: 648 }
export const LEFT_X = 51
export const RIGHT_X = 275

/** One line to draw: where it starts, how tall its letters are, its text. */
export interface DrawnLine {
  x: number
  y: number
  text: string
  size?: number
}

// The accents drawn apart, keyed by the precomposed letter: its base letter and the glyph drawn above it.
const DECOMPOSED = new Map<string, [string, string]>([
  ['é', ['e', '´']],
  ['É', ['E', '´']],
  ['è', ['e', '`']],
  ['È', ['E', '`']],
  ['ê', ['e', 'ˆ']],
  ['à', ['a', '`']],
  ['â', ['a', 'ˆ']],
  ['î', ['ı', 'ˆ']],
  ['ï', ['ı', '¨']],
  ['ô', ['o', 'ˆ']],
  ['û', ['u', 'ˆ']],
  ['ù', ['u', '`']],
  ['ç', ['c', '¸']],
])

/** « 1er »: a number with its raised « er ». */
const SUPERSCRIPT_ER = /^(\d+)er(.*)$/
const LETTER = 0.5
const SPACE = 0.3

/** Draws one line as the PDF does: pieces of one to three letters, accents apart, a space as a small gap. */
export function drawLine({ x, y, text, size = 9.5 }: DrawnLine, font = 'body'): PdfTextBox[] {
  const boxes: PdfTextBox[] = []
  const letterWidth = size * LETTER
  let cursor = x
  let pieceLength = 0
  let current: PdfTextBox | null = null
  const words = text.split(' ')
  words.forEach((word, wordIndex) => {
    // « 1er »: the « er » raised above the line, as in a week's heading.
    const superscript = SUPERSCRIPT_ER.exec(word)
    const letters = [...(superscript ? `${superscript[1]}${superscript[2]}` : word)]
    letters.forEach((letter, index) => {
      const [base, accent] = DECOMPOSED.get(letter) ?? [letter, null]
      const startsPiece = pieceLength === 0 || pieceLength >= 1 + (index % 3)
      if (startsPiece || current == null) {
        current = { text: base, x: cursor, y, width: letterWidth, height: size, font }
        boxes.push(current)
        pieceLength = 1
      } else {
        current.text += base
        current.width += letterWidth
        pieceLength += 1
      }
      if (accent === '¸') boxes.push({ text: accent, x: cursor + letterWidth * 0.4, y, width: 1, height: size, font })
      else if (accent)
        boxes.push({ text: accent, x: cursor + letterWidth * 0.3, y: y + size * 0.55, width: 2, height: size, font })
      cursor += letterWidth
      if (superscript && index === (superscript[1] ?? '').length - 1) {
        boxes.push({ text: 'er', x: cursor, y: y + 2.7, width: letterWidth * 1.4, height: size * 0.7, font })
        cursor += letterWidth * 1.4
        pieceLength = 0
        current = null
      }
    })
    if (wordIndex < words.length - 1) cursor += size * SPACE
    pieceLength = 0
  })
  return boxes
}

/** A section heading: the workbook prints a pictogram (a control character) before it, in a taller type. */
export function drawHeading(x: number, y: number, text: string): PdfTextBox[] {
  return [
    { text: '\u0002', x, y, width: 20, height: 20.1, font: 'icon' },
    ...drawLine({ x: x + 22, y, text, size: 9.5 }, 'heading'),
  ]
}

export function page(boxes: PdfTextBox[]): PdfPageLayout {
  return { ...PAGE, boxes, shapes: [] }
}

/** The issue code printed small on the workbook's last page. */
export const issueCode = (code: string) => drawLine({ x: 470, y: 36, text: code, size: 6.6 })

export interface WeekPart {
  title: string
  minutes: number
  /** Printed after the length on the same line: « . Discussion. » */
  after?: string
  /** The first line under the title: « Démonstration. … », « Discours par le président. … » */
  next?: string
  /** The title wraps: its second line, then the length. */
  wraps?: string
}

/** Lines of a column: a heading, then its numbered parts from `from`, each with a body line under it. */
export function column(x: number, heading: string | null, from: number, parts: WeekPart[], top = 587): PdfTextBox[] {
  const boxes: PdfTextBox[] = heading ? drawHeading(x, top, heading) : []
  let y = top - 20
  parts.forEach((part, index) => {
    const head = `${from + index}. ${part.title}`
    if (part.wraps) {
      boxes.push(...drawLine({ x, y, text: head }))
      y -= 11
      boxes.push(...drawLine({ x: x + 10, y, text: `${part.wraps} (${part.minutes} min)${part.after ?? ''}` }))
    } else boxes.push(...drawLine({ x, y, text: `${head} (${part.minutes} min)${part.after ?? ''}` }))
    y -= 18
    boxes.push(...drawLine({ x: x + 10, y, text: part.next ?? 'Une ligne de texte inventée sous la partie.' }))
    y -= 30
  })
  return boxes
}

export const TREASURES = 'JOYAUX DE LA PAROLE DE DIEU'
export const MINISTRY = 'APPLIQUE-TOI AU MINISTÈRE'
export const LIVING = 'VIE CHRÉTIENNE'
