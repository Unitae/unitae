// What the browser posts of a read workbook, and the weeks it leaves out on the way. Client-safe.

import { workbookWeekSchema } from '~/features/events/schemas/workbook.schema'
import type { WorkbookWeek } from './workbook.type'
import type { WorkbookRead, WorkbookWeekProblem } from './workbook-parse'

export interface SkippedWeek {
  /** The day the week started on, as the read has it (`YYYY-MM-DD`). */
  start: string
  problem: WorkbookWeekProblem | 'refused'
}

export interface WorkbookPost {
  body: { issue: string; language: string; weeks: WorkbookWeek[]; unreadWeeks: string[] }
  /** Every week not posted: the read's own skipped weeks, and the ones the week schema refuses. */
  skipped: SkippedWeek[]
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** A `YYYY-MM-DD` day that is a Monday (read in UTC: a calendar day, not an instant). */
function isMondayDay(value: string): boolean {
  return DAY.test(value) && new Date(`${value}T00:00:00Z`).getUTCDay() === 1
}

/**
 * The read, as posted: each week the schema refuses moves to `skipped` (a partial read is still posted), and the
 * skipped weeks that are Mondays are posted as `unreadWeeks`, so their meetings say the week could not be read.
 */
export function workbookPostOf(read: Extract<WorkbookRead, { ok: true }>): WorkbookPost {
  const weeks: WorkbookWeek[] = []
  const skipped: SkippedWeek[] = [...read.skipped]
  for (const week of read.workbook.weeks) {
    if (workbookWeekSchema.safeParse(week).success) weeks.push(week)
    else skipped.push({ start: week.start, problem: 'refused' })
  }
  const unreadWeeks = skipped.map(week => week.start).filter(isMondayDay)
  return {
    body: { issue: read.workbook.issue, language: read.workbook.language, weeks, unreadWeeks },
    skipped,
  }
}
