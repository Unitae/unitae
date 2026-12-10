// The midweek meeting workbook (« Vie chrétienne et ministère ») as the app keeps it once read: for each week, its
// numbered parts with their section, title, length and kind. Only what pre-filling a programme needs is kept: no body
// text, no lessons, no songs. Client-safe.

/** The workbook's three sections, in their order in the meeting. */
export const WorkbookSection = {
  Treasures: 'treasures',
  Ministry: 'ministry',
  Living: 'living',
} as const
export type WorkbookSection = (typeof WorkbookSection)[keyof typeof WorkbookSection]

/**
 * What a part is, as the workbook says it: neutral words, mapped to the congregation's part types elsewhere.
 * - `talk`: a talk or a discussion given by one brother (the first part of the treasures, the Christian life parts);
 * - `gems`: « Perles spirituelles »;
 * - `bible-reading`: the Bible reading;
 * - `demonstration`: a student part with a householder (Engage la conversation, Entretiens l'intérêt…);
 * - `student-talk`: a student talk in the ministry section (« Discours »);
 * - `discussion`: a ministry part led as a discussion with the audience (« Que diriez-vous ? »);
 * - `congregation-bible-study`: the congregation Bible study;
 * - `chairman-talk`: the short part the chairman gives, opening the ministry (« Discours par le président »). It is read
 *   and kept so the week numbers without a gap, but it is no item of the programme: the proposal never takes it.
 */
export const WorkbookPartKind = {
  Talk: 'talk',
  Gems: 'gems',
  BibleReading: 'bible-reading',
  Demonstration: 'demonstration',
  StudentTalk: 'student-talk',
  Discussion: 'discussion',
  CongregationBibleStudy: 'congregation-bible-study',
  ChairmanTalk: 'chairman-talk',
} as const
export type WorkbookPartKind = (typeof WorkbookPartKind)[keyof typeof WorkbookPartKind]

export interface WorkbookPart {
  /** Its number in the workbook: 1 to N through the week, without a gap. */
  number: number
  section: WorkbookSection
  /** Its title as printed, one line: « Gardons un cœur humble », « Engage la conversation ». */
  title: string
  minutes: number
  kind: WorkbookPartKind
}

export interface WorkbookWeek {
  /** The week's Monday, `YYYY-MM-DD`. */
  start: string
  /** The week's Bible reading as printed: « JÉRÉMIE 4-5 ». */
  reading: string
  parts: WorkbookPart[]
}

/** The languages a workbook is read in. */
export const WorkbookLanguage = { French: 'fr', English: 'en', Portuguese: 'pt-PT' } as const
export type WorkbookLanguage = (typeof WorkbookLanguage)[keyof typeof WorkbookLanguage]

export interface Workbook {
  /** The issue's first month, `YYYY-MM`: « septembre – octobre 2031 » is `2031-09`. */
  issue: string
  language: WorkbookLanguage
  weeks: WorkbookWeek[]
}
