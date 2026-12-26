import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OCR_SCALE, type OcrWord, type RecognisedPage } from '~/shared/utils/ocr-word'
import type { PdfPageLayout } from '~/shared/utils/pdf-layout'

// The PDF's layout and the recognition of its pictures are the browser's: each test says what they give.
const browser = vi.hoisted(() => ({
  pages: [] as PdfPageLayout[],
  recognise: (async () => []) as (
    data: ArrayBuffer,
    pages: { index: number; scan: boolean }[],
  ) => Promise<RecognisedPage[]>,
}))
vi.mock('~/shared/ui/pdf/load-pdfjs', () => ({ extractPdfLayout: async () => browser.pages }))
vi.mock('~/shared/ui/pdf/recognise-pdf-pages', () => ({
  recognisePdfPages: (data: ArrayBuffer, pages: { index: number; scan: boolean }[]) => browser.recognise(data, pages),
}))

const { readReceivedList } = await import('./read-received-list')

const file = new File([new Uint8Array([37, 80, 68, 70])], 'list.pdf', { type: 'application/pdf' })
const A4 = { width: 595, height: 842 }

/** One line of words at 300 dpi, its top at `top` px, a space (15 px) apart. */
function line(texts: string[], top: number, confidence = 95): OcrWord[] {
  let x = 300
  return texts.map(text => {
    const word = {
      text,
      confidence,
      bbox: { x0: x, y0: top, x1: x + text.length * 20, y1: top + 30 },
      lineBottom: top + 30,
    }
    x += text.length * 20 + 15
    return word
  })
}

const SCANNED_SPEAKER = [
  ...line(['Pierre', 'DUVAL', '06', '11', '22', '33', '44'], 1000),
  ...line(['p.duval@iwpub.org'], 1060, 40),
  ...line(['12,', '54'], 1120),
]

describe('readReceivedList', () => {
  beforeEach(() => {
    browser.recognise = async () => [{ words: SCANNED_SPEAKER, rules: [], scale: OCR_SCALE }]
  })

  it('reads a list written as text from its text, without its picture', async () => {
    browser.pages = [
      {
        ...A4,
        boxes: [{ text: 'Luc BERNARD   06 11 22 33 55   7, 9', x: 50, y: 700, width: 300, height: 10, font: 'f1' }],
        shapes: [],
        images: 0,
      },
    ]

    const read = await readReceivedList(file, () => undefined)

    expect(read.fromImage).toBe(false)
    expect(read.list.speakers.map(speaker => speaker.name)).toEqual(['Luc BERNARD'])
  })

  it('reads a scan from its picture, and lists the e-mails the engine doubted', async () => {
    browser.pages = [{ ...A4, boxes: [], shapes: [], images: 1 }]
    let recognising = false

    const read = await readReceivedList(file, () => {
      recognising = true
    })

    expect(recognising).toBe(true)
    expect(read).toMatchObject({ fromImage: true, drawn: false, doubtful: ['p.duval@jwpub.org'] })
    expect(read.list.speakers).toEqual([
      {
        name: 'Pierre DUVAL',
        phone: '06 11 22 33 44',
        phone2: '',
        email: 'p.duval@jwpub.org',
        email2: '',
        talks: [12, 54],
      },
    ])
  })

  it('keeps the text read when the engine fails, and says that the reading failed, not the PDF', async () => {
    browser.pages = [{ ...A4, boxes: [], shapes: [], images: 1 }]
    browser.recognise = async () => {
      throw new Error('OCR: starting took too long')
    }
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const read = await readReceivedList(file, () => undefined)

    expect(read).toMatchObject({ imageFailed: true, fromImage: false, doubtful: [] })
    expect(read.list.speakers).toEqual([])
    expect(logged).toHaveBeenCalledOnce()
    logged.mockRestore()
  })

  it('does not call a scan with nothing to read a failure', async () => {
    browser.pages = [{ ...A4, boxes: [], shapes: [], images: 1 }]
    browser.recognise = async () => [{ words: [], rules: [], scale: OCR_SCALE }]

    const read = await readReceivedList(file, () => undefined)

    expect(read).toMatchObject({ imageFailed: false, fromImage: false })
    expect(read.list.speakers).toEqual([])
  })
})
