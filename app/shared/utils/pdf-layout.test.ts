import { Document, Page, Text, View } from '@react-pdf/renderer'
import { createElement as h } from 'react'
import { describe, expect, it } from 'vitest'
import { renderPdfBuffer } from '~/shared/infra/pdf.server'
import { readPdfLayoutOf } from '~/tests/helpers/pdf-text'
import { layoutLines, type PdfPageLayout, type PdfTextBox } from './pdf-layout'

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
