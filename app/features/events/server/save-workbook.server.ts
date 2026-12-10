import type { Prisma } from '~/database/generated/client'
import type { Workbook } from '~/features/events/model/workbook.type'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Keeps a read workbook for its weeks: one row per issue, so saving the same issue again replaces it, its weeks and its
 * unread weeks both. The read comes validated (workbookSchema) from the browser; nothing else of the PDF is kept.
 */
export async function saveWorkbook(
  db: TransactionClient,
  workbook: Workbook & { unreadWeeks: string[] },
  congregationId: number,
  actorId: number,
): Promise<{ issue: string; weeks: number; unreadWeeks: number }> {
  const weeks = workbook.weeks as unknown as Prisma.InputJsonValue
  const { unreadWeeks } = workbook
  const saved = await db.workbook.upsert({
    where: { congregationId_issue: { congregationId, issue: workbook.issue } },
    create: {
      congregationId,
      issue: workbook.issue,
      language: workbook.language,
      weeks,
      unreadWeeks,
      uploadedById: actorId,
    },
    update: { language: workbook.language, weeks, unreadWeeks, uploadedById: actorId },
    select: { id: true },
  })

  audit({
    action: AuditAction.WorkbookSaved,
    congregationId,
    actorId,
    entityType: 'Workbook',
    entityId: saved.id,
    metadata: { issue: workbook.issue, weeks: workbook.weeks.length, unreadWeeks: unreadWeeks.length },
  })
  return { issue: workbook.issue, weeks: workbook.weeks.length, unreadWeeks: unreadWeeks.length }
}
