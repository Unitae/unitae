import type { Prisma } from '~/database/generated/client'
import type { Workbook } from '~/features/events/model/workbook.type'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Keeps a read workbook for its weeks: one row per issue, so saving the same issue again replaces it. The read comes
 * validated (workbookSchema) from the browser; nothing else of the PDF is kept.
 */
export async function saveWorkbook(
  db: TransactionClient,
  workbook: Workbook,
  congregationId: number,
  actorId: number,
): Promise<{ issue: string; weeks: number }> {
  const weeks = workbook.weeks as unknown as Prisma.InputJsonValue
  const saved = await db.workbook.upsert({
    where: { congregationId_issue: { congregationId, issue: workbook.issue } },
    create: {
      congregationId,
      issue: workbook.issue,
      language: workbook.language,
      weeks,
      uploadedById: actorId,
    },
    update: { language: workbook.language, weeks, uploadedById: actorId },
    select: { id: true },
  })

  audit({
    action: AuditAction.WorkbookSaved,
    congregationId,
    actorId,
    entityType: 'Workbook',
    entityId: saved.id,
    metadata: { issue: workbook.issue, weeks: workbook.weeks.length },
  })
  return { issue: workbook.issue, weeks: workbook.weeks.length }
}
