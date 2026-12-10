import { describe, expect, it } from 'vitest'
import type { ImageRule } from '~/shared/utils/image-rules'
import { OCR_SCALE, type OcrWord } from '~/shared/utils/ocr-word'
import type { PdfPageLayout, PdfShape, PdfTextBox } from '~/shared/utils/pdf-layout'
import { doubtfulEmails, fieldsRead, ocrPageLayout, pagesToRecognise, preferredRead } from './speaker-list-ocr'
import { type ParsedSpeakerList, readSpeakerList } from './speaker-list-parse'

const A4 = { width: 595, height: 842 }
const box = (text: string, y = 700): PdfTextBox => ({ text, x: 50, y, width: 60, height: 10, font: 'f1' })
const page = (boxes: PdfTextBox[], shapes: PdfShape[] = [], images = 0): PdfPageLayout => ({
  ...A4,
  boxes,
  shapes,
  images,
})
/** A word glyph drawn as an outline: a small path box, as Print To PDF leaves it. */
const glyphs = (y: number): PdfShape[] =>
  Array.from({ length: 6 }, (_, i) => ({ x: 50 + i * 8, y, width: 6, height: 8 }))

/** A page's picture as the engine read it: its words and the rules found on it. */
const seen = (words: OcrWord[], rules: ImageRule[] = []) => ({ words, rules, scale: OCR_SCALE })
/** A table's border across the picture, in pixels at 300 dpi. */
const WIDE_RULE: ImageRule = { x0: 150, x1: 2300, y0: 1200, y1: 1206 }

/** A word at 300 dpi: x and the top in pixels from the image's top-left, its line's bottom shared. */
function word(text: string, x0: number, top: number, confidence = 95, lineBottom = top + 30): OcrWord {
  return { text, confidence, bbox: { x0, y0: top, x1: x0 + text.length * 20, y1: top + 30 }, lineBottom }
}

function list(speakers: Partial<ParsedSpeakerList['speakers'][number]>[]): ParsedSpeakerList {
  return {
    contacts: {},
    speakers: speakers.map(fields => ({
      name: '',
      phone: '',
      phone2: '',
      email: '',
      email2: '',
      talks: [],
      ...fields,
    })),
  }
}

describe('pagesToRecognise', () => {
  it('asks for no page of a list written as text', () => {
    expect(pagesToRecognise([page([box('Pierre DUVAL')]), page([box('Luc BERNARD')])])).toEqual([])
  })

  it('asks for a page that is only an image, and not for a blank page', () => {
    expect(pagesToRecognise([page([box('Pierre DUVAL')]), page([], [], 1), page([])])).toEqual([1])
  })

  it('asks for a page partly drawn as outlines', () => {
    expect(pagesToRecognise([page([box('Contacts')], [...glyphs(600), ...glyphs(580)])])).toEqual([0])
  })
})

describe('ocrPageLayout', () => {
  it('places each word in points, its baseline on its line’s bottom from the page’s foot', () => {
    const [pierre] = ocrPageLayout(page([]), seen([word('Pierre', 300, 1000, 95, 1032)])).boxes

    expect(pierre).toEqual({ text: 'Pierre', x: 72, y: 594.32, width: 28.8, height: 7.2, font: 'ocr' })
  })

  it('keeps an underlined e-mail on the line of its label', () => {
    const boxes = ocrPageLayout(
      page([]),
      seen([
        word('Mail', 300, 1000, 95, 1030),
        // The underline stretches the e-mail's own box below the line.
        { ...word('p.duval@exemple.fr', 420, 1000, 95, 1030), bbox: { x0: 420, y0: 1000, x1: 780, y1: 1044 } },
      ]),
    ).boxes

    expect(new Set(boxes.map(each => each.y)).size).toBe(1)
  })

  it('drops a bullet, read as a sign, as a letter between a name and a contact, or as a doubtful lone sign', () => {
    const texts = ocrPageLayout(
      page([]),
      seen([
        word('Pierre', 100, 500, 95, 530),
        word('DUVAL', 240, 500, 95, 530),
        word('e', 360, 500, 91, 530),
        word('06', 400, 500, 95, 530),
        word('Luc', 100, 600, 95, 630),
        word('o', 220, 600, 88, 630),
        word('l.bernard@exemple.fr', 260, 600, 95, 630),
        word('Marc', 100, 650, 95, 680),
        word('•', 220, 650, 90, 680),
        word('06', 260, 650, 95, 680),
        word('&', 100, 700, 47, 730),
        word('07', 140, 700, 95, 730),
      ]),
    ).boxes.map(each => each.text)

    expect(texts).toEqual(['Pierre', 'DUVAL', '06', 'Luc', 'l.bernard@exemple.fr', 'Marc', '06', '07'])
  })

  it('keeps a lone « e » or « à » between words, as Portuguese and French write them', () => {
    const texts = ocrPageLayout(
      page([]),
      seen([
        word('Silva', 100, 500, 95, 530),
        word('e', 220, 500, 93, 530),
        word('Costa', 250, 500, 95, 530),
        word('à', 360, 500, 93, 530),
        word('Lisboa', 400, 500, 95, 530),
      ]),
    ).boxes.map(each => each.text)

    expect(texts).toEqual(['Silva', 'e', 'Costa', 'à', 'Lisboa'])
  })

  it('mends the jw.org domain the engine misreads', () => {
    const texts = ocrPageLayout(
      page([]),
      seen([word('p.duval@iwpub.org', 100, 500), word('l.bernard@ijwpub.org', 100, 600)]),
    ).boxes.map(each => each.text)

    expect(texts).toEqual(['p.duval@jwpub.org', 'l.bernard@jwpub.org'])
  })

  it('gives a scan the rules found in its picture as its drawn shapes, in points', () => {
    const read = ocrPageLayout(page([]), seen([word('Pierre', 100, 500)], [WIDE_RULE]))

    // A 1 pt line through the rule's middle (1203 px = 288.72 pt from the top).
    expect(read.shapes).toEqual([{ x: 36, y: 552.78, width: 516, height: 1 }])
  })

  it('measures a scan on a page several times A4 as at 300 dpi, so its text keeps the sizes the reader expects', () => {
    // A page of 2,480 × 3,508 points drawn at 1 pixel per point: the picture is an A4 scan at 300 dpi.
    const huge = { width: 2480, height: 3508, boxes: [], shapes: [] }

    const read = ocrPageLayout(huge, { words: [word('Pierre', 300, 1000, 95, 1032)], rules: [], scale: 1 })

    expect(read).toMatchObject({ width: 595.2, height: 841.92 })
    expect(read.boxes[0]).toMatchObject({ x: 72, y: 841.92 - 247.68, height: 7.2 })
  })

  it('keeps the drawn shapes of a page with text, and replaces its text', () => {
    const rule = { x: 40, y: 400, width: 500, height: 0.5 }
    const read = ocrPageLayout(page([box('garbled')], [rule]), seen([word('Pierre', 100, 500)], [WIDE_RULE]))

    expect(read.shapes).toEqual([rule])
    expect(read.boxes.map(each => each.text)).toEqual(['Pierre'])
  })
})

describe('fieldsRead', () => {
  it('counts each speaker’s name, contacts and talks', () => {
    expect(
      fieldsRead(
        list([
          { name: 'Pierre DUVAL', phone: '06 11 22 33 44', email: 'p.duval@exemple.fr', talks: [1, 2] },
          { name: 'Luc BERNARD', talks: [7] },
        ]),
      ),
    ).toBe(7)
  })
})

describe('preferredRead', () => {
  const text = list([{ name: 'Pierre DUVAL', phone: '06 11 22 33 44', talks: [1, 2] }])

  it('keeps the text read when the image read finds no more', () => {
    const image = list([{ name: 'Pierre DUVAL', phone: '06 11 22 33 44', talks: [1, 7] }])

    expect(preferredRead(text, image)).toBe('text')
  })

  it('takes the image read when it finds more', () => {
    const image = list([
      { name: 'Pierre DUVAL', phone: '06 11 22 33 44', talks: [1, 2] },
      { name: 'Luc BERNARD', talks: [9] },
    ])

    expect(preferredRead(text, image)).toBe('image')
  })
})

describe('doubtfulEmails', () => {
  it('lists the e-mails the engine was unsure of, mended, without what sticks to them', () => {
    expect(
      doubtfulEmails([
        word('p.duval@exemple.fr', 100, 500, 91),
        word('l.bernard@iwpub.org,', 100, 600, 38),
        word('VALADE', 100, 700, 40),
      ]),
    ).toEqual(['l.bernard@jwpub.org'])
  })
})

describe('a scanned table read through the layout reader', () => {
  const px = (points: number) => Math.round(points * OCR_SCALE)
  /** A cell's text at (x, baseline) in points from the page's foot, as words a space apart, in pixels. */
  function cell(text: string, x: number, baseline: number): OcrWord[] {
    let left = px(x)
    const bottom = px(842 - baseline)
    return text.split(' ').map(part => {
      const recognised = {
        text: part,
        confidence: 95,
        bbox: { x0: left, y0: bottom - 30, x1: left + part.length * 20, y1: bottom },
        lineBottom: bottom,
      }
      left += part.length * 20 + 15
      return recognised
    })
  }
  /** A row border across the table, at a height in points from the page's foot. */
  const border = (baseline: number): ImageRule => ({
    x0: px(40),
    x1: px(555),
    y0: px(842 - baseline),
    y1: px(842 - baseline) + 3,
  })
  // Word centres each cell in height: the name, the talks and the e-mails of a row sit on different lines.
  const words = [
    ...cell('Orateurs', 60, 510),
    ...cell('Discours', 200, 510),
    ...cell('Mail', 450, 510),
    ...cell('p.duval@exemple.fr', 420, 484),
    ...cell('1, 2, 3,', 200, 478),
    ...cell('Pierre DUVAL', 50, 466),
    ...cell('06 11 22 33 44', 300, 466),
    ...cell('34, 53', 200, 454),
    ...cell('l.bernard@exemple.fr', 420, 434),
    ...cell('9, 25', 200, 428),
    ...cell('Luc BERNARD', 50, 420),
    ...cell('06 11 22 33 55', 300, 420),
  ]
  const scan = page([], [], 1)

  it('merges each row between the borders found in the picture, the name first', () => {
    const read = readSpeakerList([ocrPageLayout(scan, seen(words, [border(500), border(450), border(405)]))])

    expect(read.speakers.map(({ name, phone, email, talks }) => ({ name, phone, email, talks }))).toEqual([
      { name: 'Pierre DUVAL', phone: '06 11 22 33 44', email: 'p.duval@exemple.fr', talks: [1, 2, 3, 34, 53] },
      { name: 'Luc BERNARD', phone: '06 11 22 33 55', email: 'l.bernard@exemple.fr', talks: [9, 25] },
    ])
  })

  it('reads the rows wrong without them, as a scan read before', () => {
    const read = readSpeakerList([ocrPageLayout(scan, seen(words))])

    expect(read.speakers.find(speaker => speaker.name === 'Pierre DUVAL')?.talks).not.toEqual([1, 2, 3, 34, 53])
  })
})
