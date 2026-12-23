import type JsZip from 'jszip'
import type { Prisma } from '~/database/generated/client'
import { workbookSchema } from '~/features/workbook'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { instantOf } from './import-schedules.server'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-workbooks')

/**
 * Restores the midweek workbooks kept for their weeks (2.44). An issue already kept in the target congregation is
 * replaced, as saving it again would. Each row is checked with the same schema a save uses: a row it refuses is left
 * out and named in one log line. The uploader comes back as the imported account, or empty when the archive has none.
 * Runs after the accounts are imported.
 */
export async function importWorkbooks(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<{
    id: number
    issue: string
    language: string
    weeks: unknown
    /** From archive 2.47 on. */
    unreadWeeks?: unknown
    uploadedById: number | null
    createdAt: string
    updatedAt: string
  }>(zip, 'workbooks')

  for (const record of records) {
    // From archive 2.47 on; an older archive has no unread weeks, so the issue has none.
    const parsed = workbookSchema.safeParse({
      issue: record.issue,
      language: record.language,
      weeks: record.weeks,
      unreadWeeks: record.unreadWeeks ?? [],
    })
    if (!parsed.success) {
      logger.warn('Left out a kept workbook the schema refuses', {
        congregationId,
        issue: record.issue,
        reason: parsed.error.issues[0]?.message,
      })
      continue
    }
    const { issue, language, weeks, unreadWeeks } = parsed.data
    const uploadedById = idMap.getOptional('user-accounts', record.uploadedById)
    const createdAt = instantOf(record.createdAt)
    const updatedAt = instantOf(record.updatedAt)
    if (createdAt == null || updatedAt == null) {
      logger.warn('Left out a kept workbook whose date does not read', { congregationId, issue })
      continue
    }
    const saved = await db.workbook.upsert({
      where: { congregationId_issue: { congregationId, issue } },
      create: {
        congregationId,
        issue,
        language,
        weeks: weeks as unknown as Prisma.InputJsonValue,
        unreadWeeks,
        uploadedById,
        createdAt,
        updatedAt,
      },
      update: {
        language,
        weeks: weeks as unknown as Prisma.InputJsonValue,
        unreadWeeks,
        uploadedById,
        updatedAt,
      },
      select: { id: true },
    })
    idMap.set('workbooks', record.id, saved.id)
  }
}
