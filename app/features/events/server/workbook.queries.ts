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

/** Every week start the kept workbooks cover, sorted. */
export async function listWorkbookWeekStarts(db: TransactionClient): Promise<string[]> {
  const workbooks = await db.workbook.findMany({ select: { weeks: true } })
  const starts = new Set<string>()
  for (const workbook of workbooks) {
    for (const week of workbook.weeks as unknown as WorkbookWeek[]) starts.add(week.start)
  }
  return [...starts].sort()
}
