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

// Every theme below is invented; only the workbook's fixed labels (sections, part names) are its own.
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

/** A week on two pages, as printed: treasures and ministry side by side, then the Christian life on the next page. */
function week(heading: string, ministry = MINISTRY_PARTS) {
  return [
    page([
      ...drawLine({ x: 37, y: 640, text: heading, size: 10.9 }),
      ...column(LEFT_X, TREASURES, 1, TREASURE_PARTS),
      ...column(RIGHT_X, MINISTRY, 4, ministry),
    ]),
    page(column(34, LIVING, 4 + ministry.length, LIVING_PARTS)),
  ]
}

const lastPage = (code = 'mwb31.09-F') => page(issueCode(code))

describe('readWorkbook', () => {
  it('reads a week drawn in pieces, accents apart, in two columns', () => {
    const read = readWorkbook([...week('1er-7 SEPTEMBRE JÉRÉMIE 4-5'), lastPage()])

    expect(read).toMatchObject({ ok: true, skipped: [] })
    if (!read.ok) return
    expect(read.workbook).toMatchObject({ issue: '2031-09', language: 'fr' })
    expect(read.workbook.weeks).toEqual([
      {
        start: '2031-09-01',
        reading: 'JÉRÉMIE 4-5',
        parts: [
          {
            number: 1,
            section: 'treasures',
            title: 'Gardons un cœur humble devant nos frères et nos sœurs',
            minutes: 10,
            kind: 'talk',
          },
          { number: 2, section: 'treasures', title: 'Perles spirituelles', minutes: 10, kind: 'gems' },
          { number: 3, section: 'treasures', title: 'Lecture de la Bible', minutes: 4, kind: 'bible-reading' },
          { number: 4, section: 'ministry', title: 'Engage la conversation', minutes: 3, kind: 'demonstration' },
          { number: 5, section: 'ministry', title: 'Entretiens l’intérêt', minutes: 4, kind: 'demonstration' },
          { number: 6, section: 'ministry', title: 'Explique tes croyances', minutes: 5, kind: 'demonstration' },
          { number: 7, section: 'living', title: 'Préparons-nous à prêcher', minutes: 15, kind: 'talk' },
          {
            number: 8,
            section: 'living',
            title: 'Étude biblique de l’assemblée',
            minutes: 30,
            kind: 'congregation-bible-study',
          },
        ],
      },
    ])
  })

  it('tells the ministry parts apart from what the workbook says after them', () => {
    const read = readWorkbook([
      ...week('8-14 SEPTEMBRE JÉRÉMIE 6', [
        { title: 'Fais des disciples', minutes: 2, next: 'Discours par le président. Un rappel inventé.' },
        { title: 'Que diriez-vous ?', minutes: 5, after: '. Discussion.' },
        { title: 'Explique tes croyances', minutes: 5, next: 'Discours. Un thème inventé.' },
        { title: 'Discours', minutes: 5 },
      ]),
      lastPage(),
    ])

    expect(
      read.ok && read.workbook.weeks[0]?.parts.filter(part => part.section === 'ministry').map(part => part.kind),
    ).toEqual(['talk', 'discussion', 'student-talk', 'student-talk'])
  })

  it('carries a week on where a later page says so by its days, and a page without heading on the week before', () => {
    const [firstA, firstB] = week('15-21 SEPTEMBRE JÉRÉMIE 7')
    const [secondA, secondB] = week('22-28 SEPTEMBRE JÉRÉMIE 8')
    // The first week's Christian life is printed after the second week, under its days alone.
    const carriedOn = page([
      ...drawLine({ x: 37, y: 640, text: '15-21 SEPTEMBRE', size: 10.9 }),
      ...(firstB?.boxes ?? []),
    ])

    const read = readWorkbook([firstA, secondA, secondB, carriedOn, lastPage()].filter(p => p != null))

    expect(read.ok && read.workbook.weeks.map(each => [each.start, each.parts.length])).toEqual([
      ['2031-09-15', 8],
      ['2031-09-22', 8],
    ])
  })

  it('does not take a page of days (the Memorial reading) for a week', () => {
    const memorial = page([
      ...drawLine({ x: 41, y: 382, text: 'MARDI 16 SEPTEMBRE', size: 10 }),
      ...drawLine({ x: 41, y: 360, text: '1. Une ligne (2 min)' }),
    ])

    const read = readWorkbook([memorial, ...week('29 SEPTEMBRE – 5 OCTOBRE JÉRÉMIE 9'), lastPage()])

    expect(read.ok && read.workbook.weeks.map(each => each.start)).toEqual(['2031-09-29'])
  })

  it('leaves out a week that does not read cleanly, with the reason', () => {
    // Its Christian life never comes: no study, the week stops at its sixth part.
    const [firstPage] = week('6-12 OCTOBRE JÉRÉMIE 10')
    const read = readWorkbook(
      [...week('29 SEPTEMBRE – 5 OCTOBRE JÉRÉMIE 9'), firstPage, lastPage()].filter(p => p != null),
    )

    expect(read).toMatchObject({ ok: true, skipped: [{ start: '2031-10-06', problem: 'sections' }] })
    expect(read.ok && read.workbook.weeks.map(each => each.start)).toEqual(['2031-09-29'])
  })

  it('leaves out a week whose first day is not a Monday', () => {
    const read = readWorkbook([...week('2-8 SEPTEMBRE JÉRÉMIE 4'), lastPage()])

    expect(read).toMatchObject({ ok: true, skipped: [{ start: '2031-09-02', problem: 'not-monday' }] })
  })

  it('puts a January issue’s first week in the December before it', () => {
    const read = readWorkbook([...week('29 DÉCEMBRE – 4 JANVIER ÉSAÏE 1'), lastPage('mwb32.01-F')])

    expect(read.ok && read.workbook.weeks.map(each => each.start)).toEqual(['2031-12-29'])
    expect(read.ok && read.skipped).toEqual([])
  })

  it('refuses a PDF without the workbook’s code, and names a workbook in another language', () => {
    expect(readWorkbook(week('1er-7 SEPTEMBRE JÉRÉMIE 4-5'))).toEqual({ ok: false, problem: 'not-workbook' })
    expect(readWorkbook([...week('1er-7 SEPTEMBRE JÉRÉMIE 4-5'), lastPage('mwb31.09-E')])).toEqual({
      ok: false,
      problem: 'language',
      language: 'E',
    })
  })
})
