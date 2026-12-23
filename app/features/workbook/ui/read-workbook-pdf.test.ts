import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PdfPageLayout } from '~/shared/utils/pdf-layout'
import {
  column,
  drawLine,
  issueCode,
  LEFT_X,
  LIVING,
  MINISTRY,
  page,
  RIGHT_X,
  TREASURES,
  type WeekPart,
} from '~/tests/helpers/workbook-pages'

// The PDF's layout is the browser's: each test says what pdf.js gives. Every theme below is invented.
const browser = vi.hoisted(() => ({ pages: [] as PdfPageLayout[] }))
vi.mock('~/shared/ui/pdf/load-pdfjs', () => ({ extractPdfLayout: async () => browser.pages }))

const { readWorkbookPdf } = await import('./read-workbook-pdf')

const file = new File([new Uint8Array([37, 80, 68, 70])], 'workbook.pdf', { type: 'application/pdf' })

const TREASURE_PARTS: WeekPart[] = [
  { title: 'Un sujet inventé', minutes: 10 },
  { title: 'Perles spirituelles', minutes: 10 },
  { title: 'Lecture de la Bible', minutes: 4, next: 'Un passage et sa leçon (th leçon 2).' },
]
const MINISTRY_PARTS: WeekPart[] = [
  { title: 'Engage la conversation', minutes: 3, next: 'DE MAISON EN MAISON. Une situation inventée.' },
  { title: 'Entretiens l’intérêt', minutes: 4 },
  { title: 'Explique tes croyances', minutes: 5, next: 'Démonstration. Un thème inventé.' },
]
const LIVING_PARTS: WeekPart[] = [
  { title: 'Un autre sujet inventé', minutes: 15, after: '. Discussion.' },
  { title: 'Étude biblique de l’assemblée', minutes: 30 },
]

describe('readWorkbookPdf', () => {
  beforeEach(() => {
    browser.pages = []
  })

  it('reads the workbook of the PDF: its issue and the week it holds', async () => {
    browser.pages = [
      page([
        ...drawLine({ x: 37, y: 640, text: '1er-7 SEPTEMBRE LIVRE IMAGINAIRE 1-2', size: 10.9 }),
        ...column(LEFT_X, TREASURES, 1, TREASURE_PARTS),
        ...column(RIGHT_X, MINISTRY, 4, MINISTRY_PARTS),
      ]),
      page(column(34, LIVING, 4 + MINISTRY_PARTS.length, LIVING_PARTS)),
      page(issueCode('mwb31.09-F')),
    ]

    const read = await readWorkbookPdf(file)

    expect(read).toMatchObject({ ok: true, skipped: [] })
    if (!read.ok) return
    expect(read.workbook).toMatchObject({ issue: '2031-09', language: 'fr' })
    expect(read.workbook.weeks).toHaveLength(1)
    expect(read.workbook.weeks[0]?.start).toBe('2031-09-01')
    expect(read.workbook.weeks[0]?.parts.map(part => part.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('refuses a PDF that is not a workbook', async () => {
    browser.pages = [page(drawLine({ x: 37, y: 640, text: 'Un document sans programme' }))]

    expect(await readWorkbookPdf(file)).toMatchObject({ ok: false, problem: 'not-workbook' })
  })
})
