// The workbook read from its pages: the issue (from the code printed on its last page, « mwb31.09-F »), then week by
// week the numbered parts with their section, title, length and kind. A week that does not read cleanly is left out
// with the reason, never guessed. French workbooks only for now. Pure.

import type { PdfPageLayout } from '~/shared/utils/pdf-layout'
import {
  type Workbook,
  WorkbookLanguage,
  type WorkbookPart,
  WorkbookPartKind,
  WorkbookSection,
  type WorkbookWeek,
} from './workbook.type'
import { type WorkbookLine, type WorkbookPageText, workbookPageText } from './workbook-text'

/** Why a week was left out. */
export type WorkbookWeekProblem = 'numbering' | 'sections' | 'no-study' | 'not-monday'

export type WorkbookRead =
  | { ok: true; workbook: Workbook; skipped: { start: string; problem: WorkbookWeekProblem }[] }
  | { ok: false; problem: 'not-workbook' | 'language' | 'no-week'; language?: string }

/** The code on the workbook's last page: its year, its first month and its language (F: French, E: English…). */
const ISSUE_CODE = /\bmwb(\d{2})\.(\d{2})-([A-Z]{1,3})\b/
const LANGUAGES: Record<string, WorkbookLanguage> = { F: WorkbookLanguage.French }

const MONTHS = new Map<string, number>(
  [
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
  ].map((name, index) => [name, index + 1]),
)
const MONTH = `(${[...MONTHS.keys()].join('|')})`
// « 1er-7 SEPTEMBRE JÉRÉMIE 4-5 », « 29 SEPTEMBRE – 5 OCTOBRE JÉRÉMIE 9 », and on a page carrying a week on, its days alone.
const SAME_MONTH = new RegExp(`^(\\d{1,2})(?:er)?\\s*[-–]\\s*\\d{1,2}(?:er)?\\s+${MONTH}(?:\\s+(.+))?$`)
const TWO_MONTHS = new RegExp(`^(\\d{1,2})(?:er)?\\s+${MONTH}\\s*[-–]\\s*\\d{1,2}(?:er)?\\s+${MONTH}(?:\\s+(.+))?$`)

const SECTIONS: Record<string, WorkbookSection> = {
  'JOYAUX DE LA PAROLE DE DIEU': WorkbookSection.Treasures,
  'APPLIQUE-TOI AU MINISTÈRE': WorkbookSection.Ministry,
  'VIE CHRÉTIENNE': WorkbookSection.Living,
}
const SECTION_ORDER: WorkbookSection[] = [WorkbookSection.Treasures, WorkbookSection.Ministry, WorkbookSection.Living]

const NUMBERED = /^(\d{1,2})\.\s+(.+)$/
const MINUTES = /\((\d{1,3})\s*min\)/
/** A title wraps onto this many more lines at most before its length. */
const TITLE_LINES = 3

const GEMS = /^Perles spirituelles$/i
const READING = /^Lecture de la Bible$/i
const STUDY = /^Étude biblique de l’assemblée$/i
const STUDENT_TALK = /^Discours$/i
const DEMONSTRATIONS = /^(Engage la conversation|Entretiens l’intérêt|Fais des disciples|Explique tes croyances)$/i
const SAYS_DISCUSSION = /^\.?\s*Discussion\b/i
const SAYS_TALK = /^Discours\b/i
/** « Discours par le président »: the chairman's own talk, not a student's. */
const SAYS_CHAIRMAN_TALK = /^Discours par le président\b/i
const SAYS_DEMONSTRATION = /^Démonstration\b/i

const pad = (value: number) => String(value).padStart(2, '0')

interface Heading {
  day: number
  month: number
  reading: string
}

function headingOf(text: string): Heading | null {
  const two = TWO_MONTHS.exec(text)
  if (two) return { day: Number(two[1]), month: MONTHS.get(two[2] ?? '') ?? 0, reading: (two[4] ?? '').trim() }
  const one = SAME_MONTH.exec(text)
  if (one) return { day: Number(one[1]), month: MONTHS.get(one[2] ?? '') ?? 0, reading: (one[3] ?? '').trim() }
  return null
}

/** The heading's first day as a date, in the issue's year (a January issue may start in the December before it). */
function startOf(heading: Heading, year: number, issueMonth: number): string {
  const shift = heading.month - issueMonth
  const actualYear = shift > 6 ? year - 1 : shift < -6 ? year + 1 : year
  return `${actualYear}-${pad(heading.month)}-${pad(heading.day)}`
}

const isMonday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() === 1

interface Draft {
  start: string
  reading: string
  parts: WorkbookPart[]
  section: WorkbookSection | null
}

/** The part's kind, from its section, its title and what the workbook says right after its length. */
function kindOf(section: WorkbookSection, title: string, after: string, next: string): WorkbookPartKind {
  if (section === WorkbookSection.Treasures) {
    if (GEMS.test(title)) return WorkbookPartKind.Gems
    if (READING.test(title)) return WorkbookPartKind.BibleReading
    return WorkbookPartKind.Talk
  }
  if (section === WorkbookSection.Living) {
    return STUDY.test(title) ? WorkbookPartKind.CongregationBibleStudy : WorkbookPartKind.Talk
  }
  if (STUDENT_TALK.test(title)) return WorkbookPartKind.StudentTalk
  if (SAYS_DISCUSSION.test(after) || SAYS_DISCUSSION.test(next)) return WorkbookPartKind.Discussion
  if (SAYS_CHAIRMAN_TALK.test(next)) return WorkbookPartKind.Talk
  if (SAYS_TALK.test(next)) return WorkbookPartKind.StudentTalk
  if (SAYS_DEMONSTRATION.test(next) || DEMONSTRATIONS.test(title)) return WorkbookPartKind.Demonstration
  return WorkbookPartKind.Discussion
}

/** Reads the numbered part starting at `lines[at]`: its title may wrap over the next lines, up to its length. */
function readPart(lines: WorkbookLine[], at: number, section: WorkbookSection, expected: number) {
  const first = lines[at]
  const match = first ? NUMBERED.exec(first.text) : null
  if (first == null || match == null || Number(match[1]) !== expected) return null
  let text = match[2] ?? ''
  let used = 1
  while (!MINUTES.test(text) && used <= TITLE_LINES) {
    const more = lines[at + used]
    if (more == null || more.x <= first.x) break
    text = `${text} ${more.text}`
    used += 1
  }
  const minutes = MINUTES.exec(text)
  if (minutes == null) return null
  const title = text.slice(0, minutes.index).replace(/\s+/g, ' ').trim()
  const after = text.slice(minutes.index + minutes[0].length).trim()
  const next = lines[at + used]?.text ?? ''
  const part: WorkbookPart = {
    number: expected,
    section,
    title,
    minutes: Number(minutes[1]),
    kind: kindOf(section, title, after, next),
  }
  return { part, used }
}

/** The lines of one column into the week being read: section headings, then numbered parts in sequence. */
function readColumn(lines: WorkbookLine[], week: Draft) {
  for (let at = 0; at < lines.length; ) {
    const text = lines[at]?.text ?? ''
    const section = SECTIONS[text]
    if (section) {
      week.section = section
      at += 1
      continue
    }
    const read = week.section ? readPart(lines, at, week.section, week.parts.length + 1) : null
    if (read) {
      week.parts.push(read.part)
      at += read.used
    } else at += 1
  }
}

function problemOf(week: Draft): WorkbookWeekProblem | null {
  if (!isMonday(week.start)) return 'not-monday'
  if (week.parts.length === 0 || week.parts.some((part, index) => part.number !== index + 1)) return 'numbering'
  const order = week.parts.map(part => SECTION_ORDER.indexOf(part.section))
  if (order.some((value, index) => index > 0 && value < (order[index - 1] ?? 0))) return 'sections'
  if (!SECTION_ORDER.every(section => week.parts.some(part => part.section === section))) return 'sections'
  const last = week.parts.at(-1)
  if (last?.kind !== WorkbookPartKind.CongregationBibleStudy) return 'no-study'
  return null
}

/** The pages' weeks as read, by their first day: a heading starts or carries on a week, a page without carries on. */
function draftWeeks(texts: WorkbookPageText[], year: number, issueMonth: number): Draft[] {
  const weeks = new Map<string, Draft>()
  let current: Draft | null = null
  for (const text of texts) {
    const heading = [...text.left, ...text.right].map(line => headingOf(line.text)).find(found => found != null)
    if (heading) {
      const start = startOf(heading, year, issueMonth)
      current = weeks.get(start) ?? { start, reading: heading.reading, parts: [], section: null }
      weeks.set(start, current)
      // A page carrying a week on starts in the section it names, not where the week's first page left off.
      current.section = null
    }
    if (current == null) continue
    readColumn(text.left, current)
    readColumn(text.right, current)
  }
  return [...weeks.values()].sort((a, b) => a.start.localeCompare(b.start))
}

/**
 * The workbook in these pages. A page headed by a week's days starts that week, or carries it on when the heading has
 * no reading (a week's last parts printed further on); a page without a heading carries on the week before it.
 */
export function readWorkbook(pages: PdfPageLayout[]): WorkbookRead {
  const texts = pages.map(workbookPageText)
  const code = texts
    .flatMap(text => [...text.left, ...text.right])
    .map(line => ISSUE_CODE.exec(line.text))
    .find(match => match != null)
  if (code == null) return { ok: false, problem: 'not-workbook' }
  const languageCode = code[3] ?? ''
  const language = LANGUAGES[languageCode]
  if (language == null) return { ok: false, problem: 'language', language: languageCode }
  const year = 2000 + Number(code[1])
  const issueMonth = Number(code[2])

  const read: WorkbookWeek[] = []
  const skipped: { start: string; problem: WorkbookWeekProblem }[] = []
  for (const week of draftWeeks(texts, year, issueMonth)) {
    const problem = problemOf(week)
    if (problem) skipped.push({ start: week.start, problem })
    else read.push({ start: week.start, reading: week.reading, parts: week.parts })
  }
  if (read.length === 0 && skipped.length === 0) return { ok: false, problem: 'no-week' }
  return { ok: true, workbook: { issue: `${year}-${pad(issueMonth)}`, language, weeks: read }, skipped }
}
