import type JsZip from 'jszip'
import type { Prisma } from '~/database/generated/client'
import { workbookSchema } from '~/features/events'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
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
    uploadedById: number | null
    createdAt: string
    updatedAt: string
  }>(zip, 'workbooks')

  for (const record of records) {
    const parsed = workbookSchema.safeParse({ issue: record.issue, language: record.language, weeks: record.weeks })
    if (!parsed.success) {
      logger.warn('Left out a kept workbook the schema refuses', {
        congregationId,
        issue: record.issue,
        reason: parsed.error.issues[0]?.message,
      })
      continue
    }
    const { issue, language, weeks } = parsed.data
    const uploadedById = idMap.getOptional('user-accounts', record.uploadedById)
    const updatedAt = new Date(record.updatedAt)
    const saved = await db.workbook.upsert({
      where: { congregationId_issue: { congregationId, issue } },
      create: {
        congregationId,
        issue,
        language,
        weeks: weeks as unknown as Prisma.InputJsonValue,
        uploadedById,
        createdAt: new Date(record.createdAt),
        updatedAt,
      },
      update: {
        language,
        weeks: weeks as unknown as Prisma.InputJsonValue,
        uploadedById,
        updatedAt,
      },
      select: { id: true },
    })
    idMap.set('workbooks', record.id, saved.id)
  }
}
