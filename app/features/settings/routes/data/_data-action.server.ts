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
import {
  buildStorageKey,
  deleteFileFromStorage,
  UploadTooLargeError,
  uploadFileStream,
} from '~/shared/infra/file-storage.server'
import { createLogger } from '~/shared/infra/logger.server'
import { redirectWithToast } from '../_toast.server'

const logger = createLogger('settings-data')

// 500 MB max for import archives (the request body is capped at the same size by the server, see body-limit)
const MAX_IMPORT_SIZE = 500 * 1024 * 1024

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
      { type: 'import', congregationId: actor.congregationId, userId: actor.id, storageKey, locale: getLocale() },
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
  const outcome = await storeArchive(request, storageKey, actor.congregationId)
  if (outcome.status === 'stored') {
    logger.info('Import archive uploaded', { storageKey, size: outcome.bytes })
    const job = await dataCheckQueue.add(
      'check',
      { congregationId: actor.congregationId, userId: actor.id, storageKey, locale: getLocale() },
      { jobId: crypto.randomUUID() },
    )
    return redirect(`/settings/data?import=${archive}&check=${job.id}`)
  }
  if (outcome.status === 'failed') {
    return redirectWithToast(request, '/settings/data', m.import_upload_failed(), 'error')
  }
  logger.warn('Import archive refused', { reason: outcome.reason, storageKey, congregationId: actor.congregationId })
  // A file over the cap is the only refusal the user can fix by choosing another file; the others say it is not an archive.
  const message = outcome.reason === 'too-large' ? m.import_file_too_large() : m.import_invalid_file()
  return redirectWithToast(request, '/settings/data', message, 'error')
}

/** Why an upload was refused: it is not an archive Unitae reads, or it is not one it can read at all. */
export type UploadRefusal = 'no-body' | 'no-archive' | 'wrong-extension' | 'unreadable-body' | 'too-large'

export type StoreOutcome =
  | { status: 'stored'; bytes: number }
  | { status: 'refused'; reason: UploadRefusal }
  /** The archive could not be written to storage (the store has deleted what it wrote). */
  | { status: 'failed' }

type ArchiveParser = busboy.Busboy

/**
 * Streams the request's multipart body into storage under `storageKey`. busboy with `files: 1` hands over the first
 * file part only, so the first part, when it is an `archive` named `*.unitae`, is the archive: any other first part
 * is drained, unstored. The archive counts as stored only once the whole body has been parsed, so a body cut short
 * after the archive deletes it again. A refusal or failure drains the rest of the body: a request body is capped
 * upstream (501 MB), and draining keeps the connection for the response. Only an error of the input itself destroys it.
 */
export function storeArchive(
  request: Request,
  storageKey: string,
  congregationId: number,
  maxBytes: number = MAX_IMPORT_SIZE,
): Promise<StoreOutcome> {
  const contentType = request.headers.get('content-type')
  if (!request.body || !contentType) return Promise.resolve({ status: 'refused', reason: 'no-body' })
  const input = Readable.fromWeb(request.body as NodeWebReadableStream)
  let parser: ArchiveParser
  try {
    parser = busboy({ headers: { 'content-type': contentType }, limits: { files: 1 } })
  } catch {
    // The multipart header is unusable (no boundary, for one): nothing can be read from the body.
    input.resume()
    return Promise.resolve({ status: 'refused', reason: 'unreadable-body' })
  }

  return new Promise<StoreOutcome>(resolve => {
    let settled = false
    let storing: Promise<number> | null = null
    let activeFile: Readable | null = null
    let wrongExtension = false
    // The client went away mid-body: already logged as an interruption, so the store it cut is not a storage failure.
    let interrupted = false

    const finish = (outcome: StoreOutcome) => {
      if (settled) return
      settled = true
      activeFile?.destroy()
      input.unpipe(parser)
      input.resume()
      resolve(outcome)
    }
    // A store that fails settles at once, whatever the body still holds: its outcome is the answer.
    const finishWithStoreFailure = (error: unknown) => {
      if (error instanceof UploadTooLargeError) finish({ status: 'refused', reason: 'too-large' })
      else if (interrupted) finish({ status: 'refused', reason: 'unreadable-body' })
      else {
        logger.error('Import archive could not be stored', { storageKey, congregationId, error })
        finish({ status: 'failed' })
      }
    }

    parser.on('file', (name, file, info) => {
      if (name !== 'archive' || !(info.filename ?? '').endsWith('.unitae')) {
        wrongExtension ||= name === 'archive'
        // A part being skipped can still be cut short by a broken body: its error must not go unhandled.
        file.on('error', () => undefined)
        file.resume()
        return
      }
      activeFile = file
      storing = uploadFileStream(storageKey, file, 'application/zip', maxBytes)
      storing.catch(finishWithStoreFailure)
    })
    parser.on('finish', () => {
      if (!storing) finish({ status: 'refused', reason: wrongExtension ? 'wrong-extension' : 'no-archive' })
      else
        storing.then(
          bytes => finish({ status: 'stored', bytes }),
          () => undefined,
        )
    })
    parser.on('error', (error: unknown) => {
      // The body is not a complete multipart form. An archive already on its way is cut off, and whatever it
      // stored is deleted once its store has settled.
      activeFile?.destroy(error instanceof Error ? error : new Error(String(error)))
      if (!storing) {
        finish({ status: 'refused', reason: 'unreadable-body' })
        return
      }
      storing
        .then(
          () => deleteFileFromStorage(storageKey),
          () => undefined,
        )
        .then(() => finish({ status: 'refused', reason: 'unreadable-body' }))
    })
    input.on('error', (error: unknown) => {
      interrupted = true
      logger.warn('Import archive upload interrupted', { storageKey, congregationId, error })
      parser.destroy(error instanceof Error ? error : new Error(String(error)))
    })
    input.pipe(parser)
  })
}

/** Back to the page on the archive's check, so it shows why the import did not start (expired when there is none). */
function backToCheck(archive: string, checkId: string | null): string {
  return `/settings/data?${new URLSearchParams({ import: archive, check: checkId ?? '' })}`
}
