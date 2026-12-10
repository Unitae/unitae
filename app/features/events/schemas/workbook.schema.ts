import { z } from 'zod'
import { WorkbookLanguage, WorkbookPartKind, WorkbookSection } from '~/features/events/model/workbook.type'

// The workbook as the browser read it from its PDF, posted as JSON. The read is done on the client, so every field is
// checked here: the server stores what it accepts and nothing else. Messages are for a developer reading a refusal.

const MAX_WEEKS = 12
const MAX_PARTS_PER_WEEK = 20

const issue = z.string().regex(/^\d{4}-\d{2}$/, 'issue must be YYYY-MM')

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
  section: z.enum([WorkbookSection.Treasures, WorkbookSection.Ministry, WorkbookSection.Living]),
  title: z.string().min(1).max(200),
  minutes: z.number().int().min(1).max(120),
  kind: z.enum([
    WorkbookPartKind.Talk,
    WorkbookPartKind.Gems,
    WorkbookPartKind.BibleReading,
    WorkbookPartKind.Demonstration,
    WorkbookPartKind.StudentTalk,
    WorkbookPartKind.Discussion,
    WorkbookPartKind.CongregationBibleStudy,
  ]),
})

const week = z.object({
  start: monday,
  reading: z.string().max(120),
  parts: z.array(part).min(1).max(MAX_PARTS_PER_WEEK),
})

export const workbookSchema = z.object({
  issue,
  // Every edition the reader knows (`WorkbookLanguage`), so a new one needs no change here.
  language: z.enum(Object.values(WorkbookLanguage) as [WorkbookLanguage, ...WorkbookLanguage[]]),
  weeks: z.array(week).min(1).max(MAX_WEEKS),
})

export type WorkbookInput = z.infer<typeof workbookSchema>
