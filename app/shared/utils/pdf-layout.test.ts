import { Document, Image, Page, Text, View } from '@react-pdf/renderer'
import { createElement as h } from 'react'
import { describe, expect, it } from 'vitest'
import { renderPdfBuffer } from '~/shared/infra/pdf.server'
import { readPdfLayoutOf } from '~/tests/helpers/pdf-text'
import { hasDrawnText, layoutLines, type PdfPageLayout, type PdfTextBox } from './pdf-layout'

function box(text: string, x: number, y: number, width = text.length * 5): PdfTextBox {
  return { text, x, y, width, height: 10, font: 'f1' }
}

function page(boxes: PdfTextBox[]): PdfPageLayout {
  return { width: 595, height: 842, boxes, shapes: [] }
}

describe('layoutLines', () => {
  it('joins the boxes of a baseline left to right, top to bottom, and keeps a wide gap as a wider space', () => {
    const lines = layoutLines([
      page([box('06 12 34 56 78', 200, 700), box('Paul', 40, 701), box('LEROY', 65, 699), box('Header', 40, 760)]),
    ])

    expect(lines).toEqual(['Header', 'Paul LEROY   06 12 34 56 78'])
  })

  it('reads page after page', () => {
    expect(layoutLines([page([box('First', 40, 100)]), page([box('Second', 40, 700)])])).toEqual(['First', 'Second'])
  })
})

describe('readPdfLayout', () => {
  it('gives each text box with its position, and the rules drawn under them in page coordinates', async () => {
    const document = h(
      Document,
      null,
      h(
        Page,
        { size: 'A4', style: { padding: 40 } },
        h(
          View,
          { style: { borderBottomWidth: 1, borderBottomColor: '#000000', paddingBottom: 4 } },
          h(Text, null, 'Name'),
        ),
        h(Text, null, 'Paul LEROY'),
      ),
    )

    const [first, ...rest] = await readPdfLayoutOf(await renderPdfBuffer(document))

    expect(rest).toEqual([])
    expect(first?.width).toBeCloseTo(595.28, 0)
    const name = first?.boxes.find(each => each.text === 'Name')
    const speaker = first?.boxes.find(each => each.text === 'Paul LEROY')
    expect(name?.x).toBeCloseTo(40, 0)
    expect(speaker && name && speaker.y < name.y).toBe(true)
    // The border sits between the heading and the row under it, across the page's width less its margins.
    const rule = first?.shapes.find(
      each => each.height <= 2 && each.width > 400 && name && speaker && each.y < name.y && each.y > speaker.y,
    )
    expect(rule).toBeDefined()
  })
})

/** A one-pixel PNG: the picture a scan is, at its smallest. */
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

describe('readPdfLayout images', () => {
  it('counts the pictures painted on a page, so a scan is told from a blank page', async () => {
    const document = h(
      Document,
      null,
      h(Page, { size: 'A4' }, h(Image, { src: PIXEL, style: { width: 500, height: 700 } })),
      h(Page, { size: 'A4' }),
      h(Page, { size: 'A4' }, h(Text, null, 'Paul LEROY')),
    )

    const pages = await readPdfLayoutOf(await renderPdfBuffer(document))

    expect(pages.map(each => ({ text: each.boxes.length, images: each.images }))).toEqual([
      { text: 0, images: 1 },
      { text: 0, images: 0 },
      { text: 1, images: 0 },
    ])
  })
})

describe('hasDrawnText', () => {
  /** A word drawn as outlines: one small path per letter, on a line without text. */
  const drawnWord = (x: number, y: number, letters: number) =>
    Array.from({ length: letters }, (_, index) => ({ x: x + index * 7, y, width: 6, height: 8 }))

  it('finds lines of glyph-sized paths where no text is written: text a printer driver drew as outlines', () => {
    const drawn = {
      ...page([box('Coordinateur discours public', 40, 700)]),
      shapes: [...drawnWord(40, 680, 14), ...drawnWord(40, 560, 12)],
    }
    expect(hasDrawnText([drawn])).toBe(true)
  })

  it('finds none in rules, cards, icons beside text, or a few glyph-sized marks', () => {
    const ruled = {
      ...page([box('Paul LEROY', 40, 700), box('06 11 22 33 01', 200, 700)]),
      shapes: [
        { x: 40, y: 690, width: 515, height: 0.5 },
        { x: 40, y: 600, width: 515, height: 80 },
        { x: 30, y: 699, width: 8, height: 8 },
        ...drawnWord(40, 400, 3),
      ],
    }
    expect(hasDrawnText([ruled])).toBe(false)
  })
})
