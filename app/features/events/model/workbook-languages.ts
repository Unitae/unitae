// What the workbook prints in each language it is read in: the code on its last page, its month names and week
// headings, its section headings, and the words that tell a part's kind. The printed words are matched, never shown.
// Pure.

import { WorkbookLanguage, WorkbookSection } from './workbook.type'

/** A week's heading: its first day and month, and the Bible reading printed after it (empty on a page carrying it on). */
export interface WorkbookHeading {
  day: number
  month: number
  reading: string
}

export interface WorkbookVocabulary {
  language: WorkbookLanguage
  heading: (text: string) => WorkbookHeading | null
  /** The first line of each section's heading (some editions wrap it over two lines). */
  sections: [RegExp, WorkbookSection][]
  gems: RegExp
  reading: RegExp
  study: RegExp
  /** A ministry part whose title alone says it is a student talk. */
  studentTalk: RegExp
  /** Ministry titles that are student parts with a householder. */
  demonstrations: RegExp
  /** What follows a part's length, or starts the line under it. */
  saysDiscussion: RegExp
  saysChairmanTalk: RegExp
  saysTalk: RegExp
  saysDemonstration: RegExp
}

const monthsOf = (names: string[]) => new Map(names.map((name, index) => [name, index + 1]))
const alternation = (months: Map<string, number>) => `(${[...months.keys()].join('|')})`

/** Builds a heading reader from two patterns and where their groups sit: `[day, month, reading]` group numbers. */
function headings(
  months: Map<string, number>,
  patterns: { regex: RegExp; groups: [number, number, number] }[],
): (text: string) => WorkbookHeading | null {
  return text => {
    for (const { regex, groups } of patterns) {
      const match = regex.exec(text)
      if (match == null) continue
      const month = months.get(match[groups[1]] ?? '')
      if (month == null) continue
      return { day: Number(match[groups[0]]), month, reading: (match[groups[2]] ?? '').trim() }
    }
    return null
  }
}

const FRENCH_MONTHS = monthsOf([
  'JANVIER',
  'FÉVRIER',
  'MARS',
  'AVRIL',
  'MAI',
  'JUIN',
  'JUILLET',
  'AOÛT',
  'SEPTEMBRE',
  'OCTOBRE',
  'NOVEMBRE',
  'DÉCEMBRE',
])
const FR_MONTH = alternation(FRENCH_MONTHS)

const ENGLISH_MONTHS = monthsOf([
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
])
const EN_MONTH = alternation(ENGLISH_MONTHS)

const PORTUGUESE_MONTHS = monthsOf([
  'JANEIRO',
  'FEVEREIRO',
  'MARÇO',
  'ABRIL',
  'MAIO',
  'JUNHO',
  'JULHO',
  'AGOSTO',
  'SETEMBRO',
  'OUTUBRO',
  'NOVEMBRO',
  'DEZEMBRO',
])
const PT_MONTH = alternation(PORTUGUESE_MONTHS)

const FRENCH: WorkbookVocabulary = {
  language: WorkbookLanguage.French,
  // « 1er-7 SEPTEMBRE JÉRÉMIE 4-5 », « 29 SEPTEMBRE – 5 OCTOBRE JÉRÉMIE 9 »; carrying a week on, its days alone.
  heading: headings(FRENCH_MONTHS, [
    {
      regex: new RegExp(`^(\\d{1,2})(?:er)?\\s+${FR_MONTH}\\s*[-–]\\s*\\d{1,2}(?:er)?\\s+${FR_MONTH}(?:\\s+(.+))?$`),
      groups: [1, 2, 4],
    },
    {
      regex: new RegExp(`^(\\d{1,2})(?:er)?\\s*[-–]\\s*\\d{1,2}(?:er)?\\s+${FR_MONTH}(?:\\s+(.+))?$`),
      groups: [1, 2, 3],
    },
  ]),
  sections: [
    [/^JOYAUX DE LA PAROLE DE DIEU$/, WorkbookSection.Treasures],
    [/^APPLIQUE-TOI AU MINISTÈRE$/, WorkbookSection.Ministry],
    [/^VIE CHRÉTIENNE$/, WorkbookSection.Living],
  ],
  gems: /^Perles spirituelles$/i,
  reading: /^Lecture de la Bible$/i,
  study: /^Étude biblique de l’assemblée$/i,
  studentTalk: /^Discours$/i,
  demonstrations: /^(Engage la conversation|Entretiens l’intérêt|Fais des disciples|Explique tes croyances)$/i,
  saysDiscussion: /^\.?\s*Discussion\b/i,
  saysChairmanTalk: /^Discours par le président\b/i,
  saysTalk: /^Discours\b/i,
  saysDemonstration: /^Démonstration\b/i,
}

const ENGLISH: WorkbookVocabulary = {
  language: WorkbookLanguage.English,
  // « SEPTEMBER 1-7 JEREMIAH 4-5 », « SEPTEMBER 29–OCTOBER 5 JEREMIAH 9 »; carrying a week on, its days alone.
  heading: headings(ENGLISH_MONTHS, [
    {
      regex: new RegExp(`^${EN_MONTH}\\s+(\\d{1,2})\\s*[-–]\\s*${EN_MONTH}\\s+\\d{1,2}(?:\\s+(.+))?$`),
      groups: [2, 1, 4],
    },
    { regex: new RegExp(`^${EN_MONTH}\\s+(\\d{1,2})\\s*[-–]\\s*\\d{1,2}(?:\\s+(.+))?$`), groups: [2, 1, 3] },
  ]),
  sections: [
    [/^TREASURES( FROM GOD’S WORD)?$/, WorkbookSection.Treasures],
    [/^APPLY YOURSELF( TO THE FIELD MINISTRY)?$/, WorkbookSection.Ministry],
    [/^LIVING( AS CHRISTIANS)?$/, WorkbookSection.Living],
  ],
  gems: /^Spiritual Gems$/i,
  reading: /^Bible Reading$/i,
  study: /^Congregation Bible Study$/i,
  studentTalk: /^Talk$/i,
  demonstrations: /^(Starting a Conversation|Following Up|Making Disciples|Explaining Your Beliefs)$/i,
  saysDiscussion: /^\.?\s*Discussion\b/i,
  saysChairmanTalk: /^Talk by (the )?chairman\b/i,
  saysTalk: /^Talk\b/i,
  saysDemonstration: /^Demonstration\b/i,
}

const PORTUGUESE: WorkbookVocabulary = {
  language: WorkbookLanguage.Portuguese,
  // « 1 A 7 DE SETEMBRO JEREMIAS 4-5 », « 29 DE SETEMBRO A 5 DE OUTUBRO JEREMIAS 9 »; carrying a week on, its days.
  heading: headings(PORTUGUESE_MONTHS, [
    {
      regex: new RegExp(`^(\\d{1,2})\\s+DE\\s+${PT_MONTH}\\s+A\\s+\\d{1,2}\\s+DE\\s+${PT_MONTH}(?:\\s+(.+))?$`),
      groups: [1, 2, 4],
    },
    { regex: new RegExp(`^(\\d{1,2})\\s+A\\s+\\d{1,2}\\s+DE\\s+${PT_MONTH}(?:\\s+(.+))?$`), groups: [1, 2, 3] },
  ]),
  sections: [
    [/^TESOUROS DA( PALAVRA DE DEUS)?$/, WorkbookSection.Treasures],
    [/^EMPENHE-SE( NO MINISTÉRIO)?$/, WorkbookSection.Ministry],
    [/^VIVER( COMO CRISTÃOS)?$/, WorkbookSection.Living],
  ],
  gems: /^Pérolas espirituais$/i,
  reading: /^Leitura da Bíblia$/i,
  study: /^Estudo bíblico de congregação$/i,
  studentTalk: /^Discurso$/i,
  demonstrations: /^(Iniciar conversas|Cultivar o interesse|Fazer discípulos|Explicar as suas crenças)$/i,
  // « Discurso com participação da assistência », sometimes cut at the line's end (« parti- »).
  saysDiscussion: /^\.?\s*Discurso com parti/i,
  saysChairmanTalk: /^Discurso a ser feito pelo presidente\b/i,
  saysTalk: /^Discurso\b/i,
  saysDemonstration: /^Demonstração\b/i,
}

/** The edition code printed on the last page (`mwb27.03-F`) and the vocabulary it is read with. */
export const WORKBOOK_EDITIONS = new Map<string, WorkbookVocabulary>([
  ['F', FRENCH],
  ['E', ENGLISH],
  ['TPO', PORTUGUESE],
])
