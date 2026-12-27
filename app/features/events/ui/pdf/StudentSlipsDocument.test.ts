import type { DocumentProps } from '@react-pdf/renderer'
import { createElement, type ReactElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { getLocale, locales, overwriteGetLocale } from '~/i18n/paraglide/runtime'
import { renderPdfBuffer } from '~/shared/infra/pdf.server'
import { readPdf } from '~/tests/helpers/pdf-text'
import { SLIP_HEIGHT, SLIP_WIDTH, StudentSlipDocument } from './StudentSlipDocument'
import { StudentSlipsDocument } from './StudentSlipsDocument'

const testLocale = getLocale()
afterEach(() => overwriteGetLocale(() => testLocale))

const NAMES = ['Aline', 'Bruno', 'Carla', 'David', 'Elsa']
// The longest a slip gets: two long names and the longest date.
const slip = (name: string) => ({
  name: `${name} Maximilienne Vandenberghe-Montgolfier`,
  assistant: 'Maximilienne Vandenberghe-Montgolfier',
  date: 'quarta-feira, 30 de setembro de 2026',
  partNumber: 4,
  room: 1,
})

const pagesOf = async (document: ReactElement) =>
  await readPdf(await renderPdfBuffer(document as ReactElement<DocumentProps>))

describe('StudentSlipsDocument', () => {
  it('puts four slips on a sheet, in the order given, the rest on the next', async () => {
    const pages = await pagesOf(createElement(StudentSlipsDocument, { slips: NAMES.map(slip) }))

    expect(pages).toHaveLength(2)
    const found = pages.map(({ text }) => NAMES.filter(name => text.includes(name)))
    expect(found).toEqual([NAMES.slice(0, 4), NAMES.slice(4)])
  })
})

describe('StudentSlipDocument', () => {
  it('stays on one page, of the form’s size', async () => {
    const pages = await pagesOf(createElement(StudentSlipDocument, { slip: slip('Aline') }))
    expect(pages).toHaveLength(1)
    expect(pages[0]?.width).toBeCloseTo(SLIP_WIDTH, 1)
    expect(pages[0]?.height).toBeCloseTo(SLIP_HEIGHT, 1)
  })

  // The card's height is fixed: too long a text would run over the form's code, and on a sheet into the slip below,
  // without adding a page.
  it.each(locales)('keeps its text above the form’s code, in %s', async locale => {
    overwriteGetLocale(() => locale)
    const [page] = await pagesOf(createElement(StudentSlipDocument, { slip: slip('Aline') }))
    const items = page?.items ?? []
    const code = items.find(item => item.str.startsWith('S-89') && item.y < SLIP_HEIGHT / 4)
    if (code == null) throw new Error('no form code on the slip')

    const above = items.filter(item => item.y > code.y + 1)
    expect(above.length).toBeGreaterThan(10)
    expect(Math.min(...above.map(item => item.y))).toBeGreaterThan(code.y + code.height)
    expect(code.y).toBeGreaterThan(0)
    expect(Math.max(...items.map(item => item.x + item.width))).toBeLessThan(SLIP_WIDTH)
  })
})
