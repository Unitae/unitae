import { describe, expect, it } from 'vitest'
import type { PdfTextBox } from '~/shared/utils/pdf-layout'
import { drawHeading, drawLine, page } from '~/tests/helpers/workbook-pages'
import { workbookPageText } from './workbook-text'

const box = (text: string, x: number, y: number, width: number, height = 9.5): PdfTextBox => ({
  text,
  x,
  y,
  width,
  height,
  font: 'body',
})

describe('workbookPageText', () => {
  it('puts the pieces of a word and its accents back together', () => {
    const text = workbookPageText(page(drawLine({ x: 51, y: 400, text: 'Élevés près du château, ça va' })))

    expect(text.left.map(line => line.text)).toEqual(['Élevés près du château, ça va'])
  })

  it('writes an accented i drawn over a dotless one as a plain accented i', () => {
    const text = workbookPageText(page(drawLine({ x: 51, y: 400, text: 'Naïf et maître' })))

    expect(text.left.map(line => line.text)).toEqual(['Naïf et maître'])
  })

  it('spells out ligatures and drops the headings’ pictogram', () => {
    const text = workbookPageText(page([box('ﬁdèle', 51, 400, 30), ...drawHeading(51, 300, 'VIE CHRÉTIENNE')]))

    expect(text.left.map(line => line.text)).toEqual(['fidèle', 'VIE CHRÉTIENNE'])
  })

  it('keeps two columns apart even on the same line, left first', () => {
    const text = workbookPageText(
      page([...drawLine({ x: 51, y: 400, text: 'À gauche' }), ...drawLine({ x: 275, y: 400, text: 'À droite' })]),
    )

    expect(text).toMatchObject({ left: [{ text: 'À gauche' }], right: [{ text: 'À droite' }] })
  })
})
