import { Readable } from 'node:stream'
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web'
import { parseWithZod } from '@conform-to/zod/v4'
import busboy from 'busboy'
import { redirect } from 'react-router'
import { exportOptionsSchema } from '~/features/settings/schemas/data-transfer.schema'
import { readArchiveCheck } from '~/features/settings/server/archive-check.server'
import { dataCheckQueue } from '~/features/settings/server/data-check-queue.server'
import { dataTransferQueue } from '~/features/settings/server/data-transfer-queue.server'
import { importStorageKey } from '~/features/settings/server/import-storage-key.server'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { buildStorageKey, UploadTooLargeError, uploadFileStream } from '~/shared/infra/file-storage.server'
import { createLogger } from '~/shared/infra/logger.server'
import { redirectWithToast } from '../_toast.server'

const logger = createLogger('settings-data')

// 500 MB max for import archives
const MAX_IMPORT_SIZE = 500 * 1024 * 1024

/** Kept importable from here: the page imports it from this module. */
export { importStorageKey }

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
 * Keeps the uploaded archive and starts its check in the worker. The archive is stored as it arrives, never held
 * whole in memory, and only its `.unitae` part is kept. The worker unzips and reads it, so a hostile file can only
 * cost that job. The page follows the check's job and shows what the archive holds, or why it was refused.
 */
async function uploadArchive(request: Request, actor: DataActor): Promise<Response> {
  const archive = crypto.randomUUID()
  const storageKey = buildStorageKey(actor.congregationId, 'imports', `${archive}.unitae`)
  const outcome = await storeArchive(request, storageKey)
  if (outcome.status === 'too-large') {
    return redirectWithToast(request, '/settings/data', m.import_file_too_large(), 'error')
  }
  if (outcome.status === 'refused') {
    return redirectWithToast(request, '/settings/data', m.import_invalid_file(), 'error')
  }
  logger.info('Import archive uploaded', { storageKey, size: outcome.bytes })

  const job = await dataCheckQueue.add(
    'check',
    { congregationId: actor.congregationId, userId: actor.id, storageKey, locale: getLocale() },
    { jobId: crypto.randomUUID() },
  )
  return redirect(`/settings/data?import=${archive}&check=${job.id}`)
}

type StoreOutcome = { status: 'stored'; bytes: number } | { status: 'too-large' } | { status: 'refused' }

/**
 * Streams the request's multipart body through busboy, so the first `archive` part named `*.unitae` goes into
 * storage chunk by chunk. Any other part is drained and dropped before a byte of it is stored. An upload over the
 * cap, or one the parser cannot read, leaves nothing stored (the store deletes what it wrote).
 */
function storeArchive(request: Request, storageKey: string): Promise<StoreOutcome> {
  const contentType = request.headers.get('content-type')
  if (!request.body || !contentType) return Promise.resolve({ status: 'refused' })
  const input = Readable.fromWeb(request.body as NodeWebReadableStream)
  const parser = busboy({ headers: { 'content-type': contentType }, limits: { files: 1 } })

  return new Promise<StoreOutcome>((resolve, reject) => {
    let settled = false
    let claimed = false
    let activeFile: Readable | null = null
    // The rest of the body is drained, not cut: a refusal still gets its response over the same connection.
    const settle = (outcome: StoreOutcome) => {
      if (settled) return
      settled = true
      input.unpipe(parser)
      input.resume()
      resolve(outcome)
    }
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      input.destroy()
      reject(error)
    }

    parser.on('file', (name, file, info) => {
      if (claimed || name !== 'archive' || !(info.filename ?? '').endsWith('.unitae')) {
        file.resume()
        return
      }
      claimed = true
      activeFile = file
      uploadFileStream(storageKey, file, 'application/zip', MAX_IMPORT_SIZE).then(
        bytes => settle({ status: 'stored', bytes }),
        (error: unknown) => {
          if (error instanceof UploadTooLargeError) settle({ status: 'too-large' })
          else fail(error)
        },
      )
    })
    parser.on('finish', () => {
      if (!claimed) settle({ status: 'refused' })
    })
    parser.on('error', (error: unknown) => {
      // A malformed body is refused; a part already on its way to storage is cut off, so its store deletes it.
      if (activeFile) activeFile.destroy(error as Error)
      if (claimed) fail(error)
      else settle({ status: 'refused' })
    })
    input.on('error', fail)
    input.pipe(parser)
  })
}

/** Back to the page on the archive's check, so it shows why the import did not start (expired when there is none). */
function backToCheck(archive: string, checkId: string | null): string {
  return `/settings/data?${new URLSearchParams({ import: archive, check: checkId ?? '' })}`
}
