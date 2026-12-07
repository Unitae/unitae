import type { Job } from 'bullmq'
import JsZip from 'jszip'
import { EXPORT_PROGRESS_CAP } from '~/shared/constants/limits'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { type TransactionClient, withScope } from '~/shared/infra/db.server'
import { buildStorageKey, getFileBuffer, uploadFile } from '~/shared/infra/file-storage.server'
import { createLogger } from '~/shared/infra/logger.server'
import { ARCHIVE_VERSION, type ExportOptions, type ManifestJson } from './data-transfer.type'
import type { DataTransferJobData } from './data-transfer-queue.server'
import { boardSteps } from './export-congregation-board.server'
import { eventSteps } from './export-congregation-events.server'
import { meetingTemplateSteps } from './export-congregation-meetings.server'
import { congregationPeopleSteps } from './export-congregation-people.server'
import { territorySteps } from './export-congregation-territories.server'
import type { ExportStep } from './export-steps.type'

const logger = createLogger('export-congregation')

type ExportJobData = Extract<DataTransferJobData, { type: 'export' }>

/**
 * Runs a full congregation export as a background job.
 * Returns the storage key of the generated .unitae archive.
 */
export async function runExport(job: Job<ExportJobData>): Promise<string> {
  const { congregationId, userId, options } = job.data
  await job.updateProgress(0)

  const zip = new JsZip()
  // biome-ignore lint/style/noNonNullAssertion: JsZip.folder only returns null when called on a file entry, not a new folder
  const dataDir = zip.folder('data')!
  const entityCounts: Record<string, number> = {}

  // Every read runs in a short transaction of its own, and the board files are downloaded outside any: the archive
  // of a whole congregation cannot fit in one transaction under its default 5 s timeout.
  const stepNames = await withScope(congregationId, async db =>
    buildExportSteps(db, congregationId, options).map(step => step.name),
  )
  const totalSteps = stepNames.length + (options.includeFiles ? 1 : 0)
  let completedSteps = 0

  for (const name of stepNames) {
    const lines = await withScope(congregationId, db => exportStepLines(db, congregationId, options, name))
    // Written even when empty: a restore tells a newer archive by a file being there (archivedAbsenceEvents).
    const ndjson = lines.map(line => JSON.stringify(line)).join('\n')
    dataDir.file(`${name}.ndjson`, ndjson + (lines.length > 0 ? '\n' : ''))
    entityCounts[name] = lines.length

    completedSteps++
    await job.updateProgress(Math.round((completedSteps / totalSteps) * EXPORT_PROGRESS_CAP))
  }

  if (options.includeFiles) {
    await exportFiles(zip, congregationId)
    completedSteps++
    await job.updateProgress(EXPORT_PROGRESS_CAP)
  }

  const manifest: ManifestJson = {
    version: ARCHIVE_VERSION,
    exportDate: new Date().toISOString(),
    sourceApp: 'unitae',
    entityCounts,
  }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const storageKey = buildStorageKey(congregationId, 'exports', `${job.id}.unitae`)
  await uploadFile(storageKey, buffer, 'application/zip')

  await job.updateProgress(100)

  audit({
    action: AuditAction.CongregationExported,
    congregationId,
    actorId: userId,
    entityType: 'Congregation',
    entityId: congregationId,
    metadata: { entityCounts, includeFiles: options.includeFiles, includeAuditLogs: options.includeAuditLogs },
  })

  logger.info(`Export completed for congregation ${congregationId}`, { storageKey, entityCounts })
  return storageKey
}

function exportStepLines(
  db: TransactionClient,
  congregationId: number,
  options: ExportOptions,
  name: string,
): Promise<Record<string, unknown>[]> {
  const step = buildExportSteps(db, congregationId, options).find(each => each.name === name)
  if (step == null) throw new Error(`no export step ${name}`)
  return step.export()
}

/**
 * The archive's steps, in the order the export writes them. Exported for the integration tests. Builders never touch the
 * database: each step reads when it runs.
 */
export function buildExportSteps(db: TransactionClient, congregationId: number, options: ExportOptions): ExportStep[] {
  const steps: ExportStep[] = [
    ...congregationPeopleSteps(db, congregationId),
    ...territorySteps(db),
    ...meetingTemplateSteps(db),
    ...eventSteps(db, congregationId),
    ...boardSteps(db),
  ]
  if (options.includeAuditLogs) {
    steps.push(
      {
        name: 'audit-logs',
        export: () =>
          db.auditLog.findMany({
            select: {
              id: true,
              action: true,
              entityType: true,
              entityId: true,
              actorId: true,
              actorEmail: true,
              metadata: true,
              createdAt: true,
            },
          }),
      },
      {
        name: 'data-deletion-records',
        export: () =>
          db.dataDeletionRecord.findMany({
            select: {
              id: true,
              entityType: true,
              entityId: true,
              requestedBy: true,
              requestedAt: true,
              completedAt: true,
            },
          }),
      },
    )
  }

  return steps
}

async function boardFileUris(db: TransactionClient): Promise<string[]> {
  const documents = await db.boardDocument.findMany({
    select: { uri: true, thumbnailUri: true },
  })
  const versions = await db.boardDocumentVersion.findMany({
    select: { uri: true, thumbnailUri: true },
  })

  const found = new Set<string>()
  for (const doc of documents) {
    if (doc.uri) found.add(doc.uri)
    if (doc.thumbnailUri) found.add(doc.thumbnailUri)
  }
  for (const ver of versions) {
    if (ver.uri) found.add(ver.uri)
    if (ver.thumbnailUri) found.add(ver.thumbnailUri)
  }
  return [...found]
}

async function exportFiles(zip: JsZip, congregationId: number): Promise<void> {
  // biome-ignore lint/style/noNonNullAssertion: JsZip.folder() only returns null on file entries
  const filesDir = zip.folder('files')!.folder('board')!

  // The names are read in their own transaction; the downloads below run once it has closed.
  const uris = await withScope(congregationId, boardFileUris)

  for (const uri of uris) {
    const buffer = await getFileBuffer(uri)
    if (buffer) {
      // Store using just the filename part (strip the congregationId/board/ prefix)
      // biome-ignore lint/style/noNonNullAssertion: split('/') always returns at least one element
      const filename = uri.split('/').pop()!
      filesDir.file(filename, buffer)
    } else {
      logger.warn(`File not found in storage during export: ${uri}`, { congregationId })
    }
  }
}
