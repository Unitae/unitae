import type { WorkbookWeek } from '~/features/events/model/workbook.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// Read side of the kept workbooks. Scoped by RLS (the caller runs inside withScopeFromContext).

/** The week starting on `start` in the newest kept issue that holds it, with that issue. Null when no issue holds it. */
export async function findWorkbookWeek(
  db: TransactionClient,
  start: string,
): Promise<{ week: WorkbookWeek; issue: string } | null> {
  const workbooks = await db.workbook.findMany({
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { issue: true, weeks: true },
  })
  for (const workbook of workbooks) {
    const week = (workbook.weeks as unknown as WorkbookWeek[]).find(candidate => candidate.start === start)
    if (week != null) return { week, issue: workbook.issue }
  }
  return null
}

/**
 * Each kept issue with the week starts it holds, newest kept first. Per issue, not merged: whether an issue spans a
 * meeting's week without holding it (the Memorial week) is judged on that issue alone.
 */
export async function listKeptIssueWeekStarts(db: TransactionClient): Promise<{ issue: string; starts: string[] }[]> {
  const workbooks = await db.workbook.findMany({
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { issue: true, weeks: true },
  })
  return workbooks.map(workbook => ({
    issue: workbook.issue,
    starts: (workbook.weeks as unknown as WorkbookWeek[]).map(week => week.start).sort(),
  }))
}

/** Every week start the kept workbooks cover, sorted. */
export async function listWorkbookWeekStarts(db: TransactionClient): Promise<string[]> {
  const workbooks = await db.workbook.findMany({ select: { weeks: true } })
  const starts = new Set<string>()
  for (const workbook of workbooks) {
    for (const week of workbook.weeks as unknown as WorkbookWeek[]) starts.add(week.start)
  }
  return [...starts].sort()
}
