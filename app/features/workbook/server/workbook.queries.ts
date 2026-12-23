import type { WorkbookWeek } from '~/features/workbook/model/workbook.type'
import { workbookWeekSchema } from '~/features/workbook/schemas/workbook.schema'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'

// Read side of the kept workbooks. Scoped by RLS (the caller runs inside withScopeFromContext).

const logger = createLogger('workbook-queries')

/**
 * The weeks of a kept issue as stored, each checked with the schema the browser's post is checked with: a week that no
 * longer reads is left out and logged (with the field it fails on), so the rest of the issue still serves its meetings.
 */
export function keptWeeksOf(workbook: { congregationId: number; issue: string; weeks: unknown }): WorkbookWeek[] {
  const { congregationId, issue, weeks: stored } = workbook
  if (!Array.isArray(stored)) {
    logger.warn('kept workbook weeks are not a list; the issue serves no week', { congregationId, issue })
    return []
  }
  const weeks: WorkbookWeek[] = []
  for (const row of stored) {
    const parsed = workbookWeekSchema.safeParse(row)
    if (parsed.success) {
      weeks.push(parsed.data)
      continue
    }
    logger.warn('a kept workbook week does not read; it is left out', {
      congregationId,
      issue,
      path: parsed.error.issues[0]?.path.join('.') ?? '',
    })
  }
  return weeks
}

/** The week starting on `start` in the most recently saved kept issue that holds it, with that issue. Null when no issue holds it. */
export async function findWorkbookWeek(
  db: TransactionClient,
  start: string,
): Promise<{ week: WorkbookWeek; issue: string } | null> {
  const workbooks = await db.workbook.findMany({
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { congregationId: true, issue: true, weeks: true },
  })
  for (const workbook of workbooks) {
    const week = keptWeeksOf(workbook).find(candidate => candidate.start === start)
    if (week != null) return { week, issue: workbook.issue }
  }
  return null
}

/**
 * Whether a kept issue lists the week among those its read could not make out. Only asked once no kept issue holds a
 * readable copy of the week: a readable copy always wins.
 */
export async function isUnreadWorkbookWeek(db: TransactionClient, start: string): Promise<boolean> {
  const issue = await db.workbook.findFirst({ where: { unreadWeeks: { has: start } }, select: { id: true } })
  return issue != null
}

/**
 * Each kept issue with the week starts it holds, newest kept first. Per issue, not merged: whether an issue spans a
 * meeting's week without holding it (the Memorial week) is judged on that issue alone.
 */
export async function listKeptIssueWeekStarts(db: TransactionClient): Promise<{ issue: string; starts: string[] }[]> {
  const workbooks = await db.workbook.findMany({
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { congregationId: true, issue: true, weeks: true },
  })
  return workbooks.map(workbook => ({
    issue: workbook.issue,
    starts: keptWeeksOf(workbook)
      .map(week => week.start)
      .sort(),
  }))
}

/** Every week start the kept workbooks cover, sorted. */
export async function listWorkbookWeekStarts(db: TransactionClient): Promise<string[]> {
  const workbooks = await db.workbook.findMany({ select: { congregationId: true, issue: true, weeks: true } })
  const starts = new Set<string>()
  for (const workbook of workbooks) {
    for (const week of keptWeeksOf(workbook)) starts.add(week.start)
  }
  return [...starts].sort()
}
