import { describe, expect, it } from 'vitest'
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
import { readWorkbook } from './workbook-parse'

// The parser's headings in the English and Portuguese editions, and its problems and carrying-on rules, read from
// invented pages (the same drawing as workbook-parse.test.ts). Only the workbook's fixed labels are its own.

const TREASURE_PARTS: WeekPart[] = [
  { title: 'Gardons un cœur humble devant nos frères', wraps: 'et nos sœurs', minutes: 10 },
  { title: 'Perles spirituelles', minutes: 10 },
  { title: 'Lecture de la Bible', minutes: 4, next: 'Un passage et sa leçon (th leçon 2).' },
]
const MINISTRY_PARTS: WeekPart[] = [
  { title: 'Engage la conversation', minutes: 3, next: 'DE MAISON EN MAISON. Une situation inventée.' },
  { title: 'Entretiens l’intérêt', minutes: 4 },
  { title: 'Explique tes croyances', minutes: 5, next: 'Démonstration. Un thème inventé.' },
]
const LIVING_PARTS: WeekPart[] = [
  { title: 'Préparons-nous à prêcher', minutes: 15, after: '. Discussion.' },
  { title: 'Étude biblique de l’assemblée', minutes: 30 },
]

/** A French week on two pages, as in workbook-parse.test.ts. */
function week(heading: string) {
  return [
    page([
      ...drawLine({ x: 37, y: 640, text: heading, size: 10.9 }),
      ...column(LEFT_X, TREASURES, 1, TREASURE_PARTS),
      ...column(RIGHT_X, MINISTRY, 4, MINISTRY_PARTS),
    ]),
    page(column(34, LIVING, 7, LIVING_PARTS)),
  ]
}

const lastPage = (code = 'mwb31.09-F') => page(issueCode(code))

const EN = { min: 'min.' }
const PT = { min: 'min.', style: 'cut' as const }

/** An English week on two pages: one part per section, the Christian life ending on its study. */
function englishWeek(heading: string) {
  return [
    page([
      ...drawLine({ x: 37, y: 640, text: heading, size: 10.9 }),
      ...column(LEFT_X, 'TREASURES', 1, [{ title: 'Keep Humble Before Your Brothers', minutes: 10 }], 597, {
        ...EN,
        headingRest: 'FROM GOD’S WORD',
      }),
      ...column(RIGHT_X, 'APPLY YOURSELF', 2, [{ title: 'Talk', minutes: 5 }], 597, {
        ...EN,
        headingRest: 'TO THE FIELD MINISTRY',
      }),
    ]),
    page(
      column(34, 'LIVING', 3, [{ title: 'Congregation Bible Study', minutes: 30 }], 597, {
        ...EN,
        headingRest: 'AS CHRISTIANS',
      }),
    ),
  ]
}

/** A Portuguese (Portugal) week on two pages, its words cut at their accents as that edition prints them. */
function portugueseWeek(heading: string) {
  return [
    page([
      ...drawLine({ x: 37, y: 640, text: heading, size: 10.9 }, 'body', 'cut'),
      ...column(LEFT_X, 'TESOUROS DA', 1, [{ title: 'Mantenha a humildade no coração', minutes: 10 }], 597, {
        ...PT,
        headingRest: 'PALAVRA DE DEUS',
      }),
      ...column(
        RIGHT_X,
        'EMPENHE-SE',
        2,
        [{ title: 'Fazer discípulos', minutes: 2, next: 'Discurso a ser feito pelo presidente. Um lembrete.' }],
        597,
        { ...PT, headingRest: 'NO MINISTÉRIO' },
      ),
    ]),
    page(
      column(34, 'VIVER', 3, [{ title: 'Estudo bíblico de congregação', minutes: 30 }], 597, {
        ...PT,
        headingRest: 'COMO CRISTÃOS',
      }),
    ),
  ]
}

describe('readWorkbook: two-month headings in English and Portuguese', () => {
  it('reads an English week whose heading runs into the next month', () => {
    const read = readWorkbook([...englishWeek('SEPTEMBER 29–OCTOBER 5 JEREMIAH 9'), lastPage('mwb31.09-E')])

    expect(read.ok && read.workbook.weeks.map(each => [each.start, each.reading])).toEqual([
      ['2031-09-29', 'JEREMIAH 9'],
    ])
    expect(read.ok && read.skipped).toEqual([])
  })

  it('reads a Portuguese week whose heading runs into the next month', () => {
    const read = readWorkbook([...portugueseWeek('29 DE SETEMBRO A 5 DE OUTUBRO JEREMIAS 9'), lastPage('mwb31.09-TPO')])

    expect(read.ok && read.workbook.weeks.map(each => [each.start, each.reading])).toEqual([
      ['2031-09-29', 'JEREMIAS 9'],
    ])
    expect(read.ok && read.skipped).toEqual([])
  })
})

describe('readWorkbook: years, problems and words', () => {
  it('reads a January week of a late-year issue in the year after it', () => {
    const read = readWorkbook([...week('5-11 JANVIER ÉSAÏE 1'), lastPage('mwb31.12-F')])

    expect(read.ok && read.workbook.weeks.map(each => each.start)).toEqual(['2032-01-05'])
    expect(read.ok && read.skipped).toEqual([])
  })

  it('leaves out a week with a heading and no numbered part, as numbering', () => {
    const read = readWorkbook([
      page(drawLine({ x: 37, y: 640, text: '29 SEPTEMBRE – 5 OCTOBRE JÉRÉMIE 9', size: 10.9 })),
      lastPage(),
    ])

    expect(read).toMatchObject({ ok: true, skipped: [{ start: '2031-09-29', problem: 'numbering' }] })
    expect(read.ok && read.workbook.weeks).toEqual([])
  })

  it('leaves out a week whose Christian life does not end on its study, as no-study', () => {
    const read = readWorkbook([
      page([
        ...drawLine({ x: 37, y: 640, text: '29 SEPTEMBRE – 5 OCTOBRE JÉRÉMIE 9', size: 10.9 }),
        ...column(LEFT_X, TREASURES, 1, TREASURE_PARTS),
        ...column(RIGHT_X, MINISTRY, 4, MINISTRY_PARTS),
      ]),
      page(column(34, LIVING, 7, [{ title: 'Préparons-nous à prêcher', minutes: 15 }])),
      lastPage(),
    ])

    expect(read).toMatchObject({ ok: true, skipped: [{ start: '2031-09-29', problem: 'no-study' }] })
  })

  it('refuses a workbook none of whose pages holds a week, as no-week', () => {
    expect(readWorkbook([lastPage()])).toEqual({ ok: false, problem: 'no-week' })
  })

  it('joins a word cut at the end of a title line', () => {
    const cutTreasures: WeekPart[] = [
      { title: 'Gardons un cœur humble devant nos frè-', wraps: 'res', minutes: 10 },
      ...TREASURE_PARTS.slice(1),
    ]
    const read = readWorkbook([
      page([
        ...drawLine({ x: 37, y: 640, text: '29 SEPTEMBRE – 5 OCTOBRE JÉRÉMIE 9', size: 10.9 }),
        ...column(LEFT_X, TREASURES, 1, cutTreasures),
        ...column(RIGHT_X, MINISTRY, 4, MINISTRY_PARTS),
      ]),
      page(column(34, LIVING, 7, LIVING_PARTS)),
      lastPage(),
    ])

    expect(read.ok && read.workbook.weeks[0]?.parts[0]?.title).toBe('Gardons un cœur humble devant nos frères')
  })
})

describe('readWorkbook: a week carried onto a later page, in English and Portuguese', () => {
  it('carries an English week’s Christian life on, under its days alone', () => {
    const [firstA, firstB] = englishWeek('SEPTEMBER 1-7 JEREMIAH 4-5')
    const [secondA, secondB] = englishWeek('SEPTEMBER 8-14 JEREMIAH 6')
    const carriedOn = page([
      ...drawLine({ x: 37, y: 640, text: 'SEPTEMBER 1-7', size: 10.9 }),
      ...(firstB?.boxes ?? []),
    ])

    const read = readWorkbook([firstA, secondA, secondB, carriedOn, lastPage('mwb31.09-E')].filter(p => p != null))

    expect(read.ok && read.workbook.weeks.map(each => [each.start, each.parts.length])).toEqual([
      ['2031-09-01', 3],
      ['2031-09-08', 3],
    ])
    expect(read.ok && read.skipped).toEqual([])
  })

  it('carries a Portuguese week’s Christian life on, under its days alone', () => {
    const [firstA, firstB] = portugueseWeek('1 A 7 DE SETEMBRO JEREMIAS 4-5')
    const [secondA, secondB] = portugueseWeek('8 A 14 DE SETEMBRO JEREMIAS 6')
    const carriedOn = page([
      ...drawLine({ x: 37, y: 640, text: '1 A 7 DE SETEMBRO', size: 10.9 }, 'body', 'cut'),
      ...(firstB?.boxes ?? []),
    ])

    const read = readWorkbook([firstA, secondA, secondB, carriedOn, lastPage('mwb31.09-TPO')].filter(p => p != null))

    expect(read.ok && read.workbook.weeks.map(each => [each.start, each.parts.length])).toEqual([
      ['2031-09-01', 3],
      ['2031-09-08', 3],
    ])
    expect(read.ok && read.skipped).toEqual([])
  })
})
