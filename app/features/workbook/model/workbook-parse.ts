// The workbook read from its pages: the issue (from the code printed on its last page, « mwb31.09-F »), then week by
// week the numbered parts with their section, title, length and kind. A week that does not read cleanly is left out
// with the reason, never guessed. French, English and Portuguese (Portugal) editions: `workbook-languages.ts`. Pure.

import type { PdfPageLayout } from '~/shared/utils/pdf-layout'
import { type Workbook, type WorkbookPart, WorkbookPartKind, WorkbookSection, type WorkbookWeek } from './workbook.type'
import { WORKBOOK_EDITIONS, type WorkbookHeading, type WorkbookVocabulary } from './workbook-languages'
import { type WorkbookLine, type WorkbookPageText, workbookPageText } from './workbook-text'

/** Why a week was left out. */
export type WorkbookWeekProblem = 'numbering' | 'sections' | 'no-study' | 'not-monday'

export type WorkbookRead =
  | { ok: true; workbook: Workbook; skipped: { start: string; problem: WorkbookWeekProblem }[] }
  | { ok: false; problem: 'not-workbook' | 'language' | 'no-week'; language?: string }

/** The code on the workbook's last page: its year, its first month and its edition (F: French, E: English, TPO…). */
const ISSUE_CODE = /\bmwb(\d{2})\.(\d{2})-([A-Z]{1,3})\b/
const SECTION_ORDER: WorkbookSection[] = [WorkbookSection.Treasures, WorkbookSection.Ministry, WorkbookSection.Living]

const NUMBERED = /^(\d{1,2})\.\s+(.+)$/
/** « (10 min) », « (10 min.) ». */
const MINUTES = /\((\d{1,3})\s*min\.?\)/
/** A title wraps onto this many more lines at most before its length. */
const TITLE_LINES = 3
const WORD_CUT = /\p{Ll}-$/u
const STARTS_LOWER = /^\p{Ll}/u

const pad = (value: number) => String(value).padStart(2, '0')

/** The heading's first day as a date, in the issue's year (a January issue may start in the December before it). */
function startOf(heading: WorkbookHeading, year: number, issueMonth: number): string {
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
function kindOf(v: WorkbookVocabulary, section: WorkbookSection, title: string, after: string, next: string) {
  if (section === WorkbookSection.Treasures) {
    if (v.gems.test(title)) return WorkbookPartKind.Gems
    if (v.reading.test(title)) return WorkbookPartKind.BibleReading
    return WorkbookPartKind.Talk
  }
  if (section === WorkbookSection.Living) {
    return v.study.test(title) ? WorkbookPartKind.CongregationBibleStudy : WorkbookPartKind.Talk
  }
  return ministryKindOf(v, title, after, next)
}

/** A ministry part's kind. The chairman's part comes first: « Talk by chairman » also starts with « Talk ». */
function ministryKindOf(v: WorkbookVocabulary, title: string, after: string, next: string) {
  if (v.saysChairmanTalk.test(after) || v.saysChairmanTalk.test(next)) return WorkbookPartKind.ChairmanTalk
  if (v.studentTalk.test(title)) return WorkbookPartKind.StudentTalk
  if (v.saysDiscussion.test(after) || v.saysDiscussion.test(next)) return WorkbookPartKind.Discussion
  if (v.saysTalk.test(next)) return WorkbookPartKind.StudentTalk
  if (v.saysDemonstration.test(next) || v.demonstrations.test(title)) return WorkbookPartKind.Demonstration
  return WorkbookPartKind.Discussion
}

/** Reads the numbered part starting at `lines[at]`: its title may wrap over the next lines, up to its length. */
function readPart(
  v: WorkbookVocabulary,
  lines: WorkbookLine[],
  at: number,
  section: WorkbookSection,
  expected: number,
) {
  const first = lines[at]
  const match = first ? NUMBERED.exec(first.text) : null
  if (first == null || match == null || Number(match[1]) !== expected) return null
  let text = match[2] ?? ''
  let used = 1
  while (!MINUTES.test(text) && used <= TITLE_LINES) {
    const more = lines[at + used]
    if (more == null || more.x <= first.x) break
    // A word cut at the line's end (« arrogân- » + « cia ») is joined back; a space otherwise.
    text =
      WORD_CUT.test(text) && STARTS_LOWER.test(more.text) ? `${text.slice(0, -1)}${more.text}` : `${text} ${more.text}`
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
    kind: kindOf(v, section, title, after, next),
  }
  return { part, used }
}

/** The lines of one column into the week being read: section headings, then numbered parts in sequence. */
function readColumn(v: WorkbookVocabulary, lines: WorkbookLine[], week: Draft) {
  for (let at = 0; at < lines.length; ) {
    const text = lines[at]?.text ?? ''
    const section = v.sections.find(([heading]) => heading.test(text))?.[1]
    if (section) {
      week.section = section
      at += 1
      continue
    }
    const read = week.section ? readPart(v, lines, at, week.section, week.parts.length + 1) : null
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
function draftWeeks(v: WorkbookVocabulary, texts: WorkbookPageText[], year: number, issueMonth: number): Draft[] {
  const weeks = new Map<string, Draft>()
  let current: Draft | null = null
  for (const text of texts) {
    const heading = [...text.left, ...text.right].map(line => v.heading(line.text)).find(found => found != null)
    if (heading) {
      const start = startOf(heading, year, issueMonth)
      current = weeks.get(start) ?? { start, reading: heading.reading, parts: [], section: null }
      weeks.set(start, current)
      // A page carrying a week on starts in the section it names, not where the week's first page left off.
      current.section = null
    }
    if (current == null) continue
    readColumn(v, text.left, current)
    readColumn(v, text.right, current)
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
  const vocabulary = WORKBOOK_EDITIONS.get(languageCode)
  if (vocabulary == null) return { ok: false, problem: 'language', language: languageCode }
  const year = 2000 + Number(code[1])
  const issueMonth = Number(code[2])

  const read: WorkbookWeek[] = []
  const skipped: { start: string; problem: WorkbookWeekProblem }[] = []
  for (const week of draftWeeks(vocabulary, texts, year, issueMonth)) {
    const problem = problemOf(week)
    if (problem) skipped.push({ start: week.start, problem })
    else read.push({ start: week.start, reading: week.reading, parts: week.parts })
  }
  if (read.length === 0 && skipped.length === 0) return { ok: false, problem: 'no-week' }
  return {
    ok: true,
    workbook: { issue: `${year}-${pad(issueMonth)}`, language: vocabulary.language, weeks: read },
    skipped,
  }
}
