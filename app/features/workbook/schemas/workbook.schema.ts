import { z } from 'zod'
import { WorkbookLanguage, WorkbookPartKind, WorkbookSection } from '~/features/workbook/model/workbook.type'

// The workbook as the browser read it from its PDF, posted as JSON. The read is done on the client, so every field is
// checked here: the server stores what it accepts and nothing else. Messages are for a developer reading a refusal.

const MAX_WEEKS = 12
const MAX_PARTS_PER_WEEK = 20
// Every week of a year of issues at most, the unread ones included.
const MAX_UNREAD_WEEKS = 60

const issue = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'issue must be YYYY-MM')

/** A `YYYY-MM-DD` day that exists and is a Monday (day of week 1, in UTC: the date is a calendar day, not an instant). */
const monday = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'start must be YYYY-MM-DD')
  .refine(value => {
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && date.getUTCDay() === 1
  }, 'start must be an existing Monday')

const part = z.object({
  number: z.number().int().min(1).max(30),
  section: z.enum(Object.values(WorkbookSection) as [WorkbookSection, ...WorkbookSection[]]),
  title: z.string().min(1).max(200),
  minutes: z.number().int().min(1).max(120),
  kind: z.enum(Object.values(WorkbookPartKind) as [WorkbookPartKind, ...WorkbookPartKind[]]),
})

/** One week as the browser posts it; also the check of each week read back from the database. */
export const workbookWeekSchema = z
  .object({
    start: monday,
    reading: z.string().max(120),
    parts: z.array(part).min(1).max(MAX_PARTS_PER_WEEK),
  })
  .superRefine((value, context) => {
    const numbers = value.parts.map(each => each.number)
    if (new Set(numbers).size !== numbers.length) {
      context.addIssue({ code: 'custom', path: ['parts'], message: 'part numbers must be unique in a week' })
    }
  })

/**
 * The weeks the read could not make out (their Mondays, or the day a skipped week started on). Not checked for being
 * Mondays: a partial read must never be refused for one of them, so the browser sends the Mondays only.
 */
const unreadWeek = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'unread week must be YYYY-MM-DD')

export const workbookSchema = z
  .object({
    issue,
    // Every edition the reader knows (`WorkbookLanguage`), so a new one needs no change here.
    language: z.enum(Object.values(WorkbookLanguage) as [WorkbookLanguage, ...WorkbookLanguage[]]),
    weeks: z.array(workbookWeekSchema).min(1).max(MAX_WEEKS),
    unreadWeeks: z.array(unreadWeek).max(MAX_UNREAD_WEEKS).default([]),
  })
  .superRefine((value, context) => {
    const starts = value.weeks.map(week => week.start)
    if (new Set(starts).size !== starts.length) {
      context.addIssue({ code: 'custom', path: ['weeks'], message: 'week starts must be unique in an issue' })
    }
    if (new Set(value.unreadWeeks).size !== value.unreadWeeks.length) {
      context.addIssue({ code: 'custom', path: ['unreadWeeks'], message: 'unread weeks must be unique' })
    }
  })

export type WorkbookInput = z.infer<typeof workbookSchema>
