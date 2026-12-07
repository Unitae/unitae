import { parseWithZod } from '@conform-to/zod/v4'
import { type FileUpload, parseFormData } from '@mjackson/form-data-parser'
import { redirect } from 'react-router'
import { exportOptionsSchema } from '~/features/settings/schemas/data-transfer.schema'
import { readArchiveCheck } from '~/features/settings/server/archive-check.server'
import { dataCheckQueue } from '~/features/settings/server/data-check-queue.server'
import { dataTransferQueue } from '~/features/settings/server/data-transfer-queue.server'
import { isOwnedImportKey } from '~/features/settings/server/import-storage-key.server'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { buildStorageKey, uploadFile } from '~/shared/infra/file-storage.server'
import { createLogger } from '~/shared/infra/logger.server'
import { redirectWithToast } from '../_toast.server'

const logger = createLogger('settings-data')

// 500 MB max for import archives
const MAX_IMPORT_SIZE = 500 * 1024 * 1024
const ARCHIVE_ID = /^[0-9a-f-]{36}$/

/** Where an uploaded archive is kept: only an id the server minted, inside the congregation's own folder. */
export function importStorageKey(congregationId: number, archive: string | null): string | null {
  if (archive == null || !ARCHIVE_ID.test(archive)) return null
  const key = buildStorageKey(congregationId, 'imports', `${archive}.unitae`)
  return isOwnedImportKey(congregationId, key) ? key : null
}

interface DataActor {
  id: number
  congregationId: number
  canExport: boolean
  canImport: boolean
}

/** Starts an export; reads an uploaded archive; starts the import of an archive read before. */
export async function handleDataAction(request: Request, actor: DataActor): Promise<Response> {
  if (request.headers.get('Content-Type')?.startsWith('multipart/form-data')) {
    if (!actor.canImport) throw redirect('/settings/data')
    return uploadArchive(request, actor)
  }

  const formData = await request.formData()
  const intent = formData.get('intent')

  if (intent === 'export' && actor.canExport) {
    const submission = parseWithZod(formData, { schema: exportOptionsSchema })
    if (submission.status !== 'success') throw redirect('/settings/data')
    const job = await dataTransferQueue.add(
      'export',
      {
        type: 'export',
        congregationId: actor.congregationId,
        userId: actor.id,
        options: { includeFiles: submission.value.includeFiles, includeAuditLogs: submission.value.includeAuditLogs },
      },
      { jobId: crypto.randomUUID() },
    )
    return redirect(`/settings/data?export=${job.id}`)
  }

  if (intent === 'confirm-import' && actor.canImport) {
    // The archive id comes back from the form: only a key this congregation could have minted is accepted.
    const archive = formData.get('archive') as string | null
    const storageKey = importStorageKey(actor.congregationId, archive)
    if (!storageKey) {
      logger.warn('import confirm: rejected archive not owned by caller', { actorId: actor.id })
      throw redirect('/settings/data')
    }
    // Only an archive whose check passed, for this caller and this archive, is imported: the check is what shows
    // its contents to the caller. Anything else goes back to the page, which says why.
    const checkId = formData.get('check') as string | null
    const check = await readArchiveCheck(
      checkId,
      { congregationId: actor.congregationId, userId: actor.id },
      storageKey,
    )
    if (check.state !== 'ready') {
      logger.warn('import confirm: archive check not passed', { actorId: actor.id, state: check.state })
      throw redirect(backToCheck(archive as string, checkId))
    }
    const job = await dataTransferQueue.add(
      'import',
      { type: 'import', congregationId: actor.congregationId, userId: actor.id, storageKey },
      { jobId: crypto.randomUUID() },
    )
    return redirect(`/settings/data?importJob=${job.id}`)
  }

  throw redirect('/settings/data')
}

/**
 * Keeps the uploaded archive and starts its check in the worker. The web process buffers the upload to store it,
 * but never opens the archive: unzipping and reading it happen in the worker, where a hostile file can only cost
 * that job. The page follows the check's job and shows what the archive holds, or why it was refused.
 */
async function uploadArchive(request: Request, actor: DataActor): Promise<Response> {
  let uploaded: { name: string; bytes: Buffer } | null = null
  await parseFormData(request, { maxFileSize: MAX_IMPORT_SIZE }, async (fileUpload: FileUpload) => {
    if (fileUpload.fieldName !== 'archive') return
    uploaded = { name: fileUpload.name, bytes: await readStream(fileUpload.stream()) }
  })
  const file = uploaded as { name: string; bytes: Buffer } | null
  if (!file || !file.name.endsWith('.unitae')) {
    return redirectWithToast(request, '/settings/data', m.import_invalid_file(), 'error')
  }

  const archive = crypto.randomUUID()
  const storageKey = buildStorageKey(actor.congregationId, 'imports', `${archive}.unitae`)
  await uploadFile(storageKey, file.bytes, 'application/zip')
  logger.info('Import archive uploaded', { storageKey, size: file.bytes.length })

  const job = await dataCheckQueue.add(
    'check',
    { congregationId: actor.congregationId, userId: actor.id, storageKey, locale: getLocale() },
    { jobId: crypto.randomUUID() },
  )
  return redirect(`/settings/data?import=${archive}&check=${job.id}`)
}

async function readStream(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Buffer[] = []
  const reader = stream.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

/** Back to the page on the archive's check, so it shows why the import did not start (expired when there is none). */
function backToCheck(archive: string, checkId: string | null): string {
  return `/settings/data?${new URLSearchParams({ import: archive, check: checkId ?? '' })}`
}
