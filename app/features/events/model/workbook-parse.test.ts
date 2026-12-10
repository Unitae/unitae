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
import type { WorkbookPart } from './workbook.type'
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
    ).toEqual(['chairman-talk', 'discussion', 'student-talk', 'student-talk'])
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

  it('refuses a PDF without the workbook’s code, and names an edition it cannot read', () => {
    expect(readWorkbook(week('1er-7 SEPTEMBRE JÉRÉMIE 4-5'))).toEqual({ ok: false, problem: 'not-workbook' })
    expect(readWorkbook([...week('1er-7 SEPTEMBRE JÉRÉMIE 4-5'), lastPage('mwb31.09-S')])).toEqual({
      ok: false,
      problem: 'language',
      language: 'S',
    })
  })
})

/** The kinds of a read week, in order: what the editions must agree on whatever their words. */
const kinds = (parts: WorkbookPart[] | undefined) => parts?.map(part => `${part.section}:${part.kind}:${part.minutes}`)

describe('readWorkbook in English', () => {
  it('reads an English week: month first, two-line headings, « min. », its own words for each kind', () => {
    const edition = { min: 'min.' }
    const read = readWorkbook([
      page([
        ...drawLine({ x: 37, y: 640, text: 'SEPTEMBER 1-7 JEREMIAH 4-5', size: 10.9 }),
        ...column(
          LEFT_X,
          'TREASURES',
          1,
          [
            { title: 'Keep Humble Before Your Brothers', minutes: 10 },
            { title: 'Spiritual Gems', minutes: 10 },
            { title: 'Bible Reading', minutes: 4 },
          ],
          597,
          { ...edition, headingRest: 'FROM GOD’S WORD' },
        ),
        ...column(
          RIGHT_X,
          'APPLY YOURSELF',
          4,
          [
            { title: 'Making Disciples', minutes: 2, next: 'Talk by chairman. An invented reminder.' },
            { title: 'What Would You Say?', minutes: 5, next: 'Discussion.' },
            { title: 'Explaining Your Beliefs', minutes: 5, next: 'Demonstration. An invented theme.' },
            { title: 'Talk', minutes: 5 },
          ],
          597,
          { ...edition, headingRest: 'TO THE FIELD MINISTRY' },
        ),
      ]),
      page(
        column(
          34,
          'LIVING',
          8,
          [
            { title: 'Getting Ready to Preach', minutes: 15, after: ' Discussion.' },
            { title: 'Congregation Bible Study', minutes: 30 },
          ],
          597,
          { ...edition, headingRest: 'AS CHRISTIANS' },
        ),
      ),
      page(drawLine({ x: 41, y: 382, text: 'TUESDAY, SEPTEMBER 16', size: 10 })),
      lastPage('mwb31.09-E'),
    ])

    expect(read).toMatchObject({ ok: true, skipped: [], workbook: { issue: '2031-09', language: 'en' } })
    const week = read.ok ? read.workbook.weeks[0] : undefined
    expect(week).toMatchObject({ start: '2031-09-01', reading: 'JEREMIAH 4-5' })
    expect(week?.parts.map(part => part.title)).toContain('Keep Humble Before Your Brothers')
    expect(kinds(week?.parts)).toEqual([
      'treasures:talk:10',
      'treasures:gems:10',
      'treasures:bible-reading:4',
      'ministry:chairman-talk:2',
      'ministry:discussion:5',
      'ministry:demonstration:5',
      'ministry:student-talk:5',
      'living:talk:15',
      'living:congregation-bible-study:30',
    ])
  })
})

describe('readWorkbook in Portuguese (Portugal)', () => {
  it('reads a week whose words are cut at their accents, cedillas written before their c', () => {
    const edition = { min: 'min.', style: 'cut' as const }
    const line = (lineX: number, lineY: number, text: string, size = 9.5) =>
      drawLine({ x: lineX, y: lineY, text, size }, 'body', 'cut')
    const read = readWorkbook([
      page([
        ...line(37, 640, '1 A 7 DE SETEMBRO JEREMIAS 4-5', 10.9),
        ...column(
          LEFT_X,
          'TESOUROS DA',
          1,
          [
            { title: 'Mantenha a humildade no coração', minutes: 10 },
            { title: 'Pérolas espirituais', minutes: 10 },
            { title: 'Leitura da Bíblia', minutes: 4 },
          ],
          597,
          { ...edition, headingRest: 'PALAVRA DE DEUS' },
        ),
        ...column(
          RIGHT_X,
          'EMPENHE-SE',
          4,
          [
            { title: 'Fazer discípulos', minutes: 2, next: 'Discurso a ser feito pelo presidente. Um lembrete.' },
            { title: 'O que diria?', minutes: 5, after: ' Discurso com participação da assistência.' },
            { title: 'Explicar as suas crenças', minutes: 5, next: 'Discurso. Um tema inventado.' },
          ],
          597,
          { ...edition, headingRest: 'NO MINISTÉRIO' },
        ),
      ]),
      page(
        column(
          34,
          'VIVER',
          7,
          [
            { title: 'Está preparado enquanto é jovem?', minutes: 15 },
            { title: 'Estudo bíblico de congregação', minutes: 30 },
          ],
          597,
          { ...edition, headingRest: 'COMO CRISTÃOS' },
        ),
      ),
      page(line(41, 382, 'TERÇA-FEIRA, 16 DE SETEMBRO', 10)),
      lastPage('mwb31.09-TPO'),
    ])

    expect(read).toMatchObject({ ok: true, skipped: [], workbook: { language: 'pt-PT' } })
    const week = read.ok ? read.workbook.weeks[0] : undefined
    expect(week).toMatchObject({ start: '2031-09-01', reading: 'JEREMIAS 4-5' })
    expect(week?.parts.map(part => part.title)).toEqual([
      'Mantenha a humildade no coração',
      'Pérolas espirituais',
      'Leitura da Bíblia',
      'Fazer discípulos',
      'O que diria?',
      'Explicar as suas crenças',
      'Está preparado enquanto é jovem?',
      'Estudo bíblico de congregação',
    ])
    expect(kinds(week?.parts)).toEqual([
      'treasures:talk:10',
      'treasures:gems:10',
      'treasures:bible-reading:4',
      'ministry:chairman-talk:2',
      'ministry:discussion:5',
      'ministry:student-talk:5',
      'living:talk:15',
      'living:congregation-bible-study:30',
    ])
  })
})
