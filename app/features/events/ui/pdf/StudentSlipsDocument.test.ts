import type { DocumentProps } from '@react-pdf/renderer'
import { createElement, type ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { renderPdfBuffer } from '~/shared/infra/pdf.server'
import { readPdf } from '~/tests/helpers/pdf-text'
import { StudentSlipDocument } from './StudentSlipDocument'
import { StudentSlipsDocument } from './StudentSlipsDocument'

const NAMES = ['Aline', 'Bruno', 'Carla', 'David', 'Elsa']
// The longest a slip gets: two long names and the longest date.
const slip = (name: string) => ({
  name: `${name} Vandenberghe-Montgolfier`,
  assistant: 'Maximilienne Vandenberghe-Montgolfier',
  date: 'mercredi 30 septembre 2026',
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
  it('stays on one page', async () => {
    const pages = await pagesOf(createElement(StudentSlipDocument, { slip: slip('Aline') }))
    expect(pages).toHaveLength(1)
  })
})
