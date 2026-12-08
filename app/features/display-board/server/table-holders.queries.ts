import { type TableHolders, type TemplateTask, tableHoldersOf } from '~/features/display-board/model/table-holders'
import type { TransactionClient } from '~/shared/infra/db.server'

// The holders of a schedule's tasks, read from its template: what each task may be held by. A « Tableau de rotation »
// offers one column per group only when every task is held by groups (table-holders).

/** The template fields a task's holders are read from. */
export const TEMPLATE_TASK_SELECT = {
  allowsGroup: true,
  allowsText: true,
  allowedRoles: { select: { roleId: true } },
} as const

interface TemplateTaskRow {
  allowsGroup: boolean
  allowsText: boolean
  allowedRoles: { roleId: number }[]
}

/** The holders of the tasks in these rows, as the table reads them. */
export function holdersOfTasks(rows: TemplateTaskRow[]): TableHolders {
  const tasks: TemplateTask[] = rows.map(row => ({
    allowsGroup: row.allowsGroup,
    allowsText: row.allowsText,
    allowedRoles: row.allowedRoles.length,
  }))
  return tableHoldersOf(tasks)
}

/** The holders of one schedule template's tasks, in its congregation. */
export async function scheduleHoldersOf(
  db: TransactionClient,
  congregationId: number,
  scheduleTemplateId: number,
): Promise<TableHolders> {
  const rows = await db.templateItem.findMany({
    where: { congregationId, scheduleTemplateId },
    select: TEMPLATE_TASK_SELECT,
  })
  return holdersOfTasks(rows)
}
