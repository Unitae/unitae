import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The import and export page's form: each intent needs its own right, an archive is only ever one the server minted
// in the congregation's folder, and an upload that is not an archive is refused before anything is read. Queued jobs
// are recorded in memory; stored archives go to a scratch folder of the local storage driver.

const { queued, checks, storageRoot } = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const storageRoot = mkdtempSync(join(tmpdir(), 'unitae-action-storage-'))
  process.env.UNITAE_STORAGE_PATH = storageRoot
  return {
    queued: [] as { name: string; data: Record<string, unknown> }[],
    checks: new Map<string, Record<string, unknown>>(),
    storageRoot,
  }
})

vi.mock('~/features/settings/server/data-transfer-queue.server', () => ({
  dataTransferQueue: {
    add: vi.fn(async (name: string, data: Record<string, unknown>) => {
      queued.push({ name, data })
      return { id: '6a1f2c3d-0000-4000-8000-000000000081' }
    }),
  },
}))
vi.mock('~/features/settings/server/data-check-queue.server', () => ({
  dataCheckQueue: {
    add: vi.fn(async (name: string, data: Record<string, unknown>) => {
      queued.push({ name, data })
      return { id: '6a1f2c3d-0000-4000-8000-0000000000c1' }
    }),
    getJob: vi.fn(async (id: string) => checks.get(id)),
  },
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: vi.fn(async () => ({ flash: vi.fn() })),
  commitSession: vi.fn(async () => 'flash=1'),
}))

const { handleDataAction, storeArchive } = await import('./_data-action.server')
const { importStorageKey } = await import('~/features/settings/server/import-storage-key.server')
const { getFileBuffer } = await import('~/shared/infra/file-storage.server')
const { readdir, rm, writeFile } = await import('node:fs/promises')
const { join } = await import('node:path')

const URL = 'https://unitae.example.test/settings/data'
const ARCHIVE = '6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f'
const UPLOADED_KEY = /^1\/imports\/[0-9a-f-]{36}\.unitae$/
const CHECK_DATA = { congregationId: 1, userId: 7, locale: 'fr' }
/** A check the worker completed for this caller and archive key, with a summary to show. */
function passedCheck(storageKey: string): Record<string, unknown> {
  return {
    id: '6a1f2c3d-0000-4000-8000-0000000000c1',
    data: { ...CHECK_DATA, storageKey },
    returnvalue: { entityCounts: {}, conflicts: [], warnings: [] },
    failedReason: null,
    state: 'completed',
    getState: async () => 'completed',
  }
}
const ADMIN = { id: 7, congregationId: 1, canExport: true, canImport: true }
const EXPORTER = { id: 8, congregationId: 1, canExport: true, canImport: false }
/** Bytes large enough to cross several chunks of the stream, so the test sees the archive stored whole. */
const ARCHIVE_BYTES = Buffer.from(Array.from({ length: 300_000 }, (_, index) => index % 251))

async function settle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (thrown) {
    if (thrown instanceof Response) return thrown
    throw thrown
  }
}

const post = (fields: Record<string, string>) => new Request(URL, { method: 'POST', body: new URLSearchParams(fields) })

function upload(name: string, bytes: Buffer = ARCHIVE_BYTES): Request {
  const body = new FormData()
  body.set('archive', new File([new Uint8Array(bytes)], name, { type: 'application/zip' }))
  return new Request(URL, { method: 'POST', body })
}

/** The archives stored for congregation 1, by file name. */
async function storedImports(): Promise<string[]> {
  return readdir(join(storageRoot, '1', 'imports')).catch(() => [])
}

beforeEach(async () => {
  queued.length = 0
  await rm(join(storageRoot, '1', 'imports'), { recursive: true, force: true })
})

afterAll(async () => {
  await rm(storageRoot, { recursive: true, force: true })
})

const BOUNDARY = 'unitae-test-boundary'
const encoder = new TextEncoder()

/** A multipart body, streamed in one chunk per part, so a test can cut it wherever it likes. */
function multipartStream(chunks: string[], close = true) {
  const pieces = close ? [...chunks, `\r\n--${BOUNDARY}--\r\n`] : chunks
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of pieces) controller.enqueue(encoder.encode(piece))
      controller.close()
    },
  })
}

function filePart(name: string, filename: string, content: string): string {
  return `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: application/zip\r\n\r\n${content}`
}

function streamedRequest(body: ReadableStream<Uint8Array>): Request {
  return new Request(URL, {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
    body,
    duplex: 'half',
  } as RequestInit)
}

describe('an upload that is interrupted or broken', () => {
  it('stores nothing and queues no check when the connection is cut mid-archive', async () => {
    const cut = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(filePart('archive', 'backup.unitae', 'PK partial bytes')))
        setTimeout(() => controller.error(new Error('socket reset')), 20)
      },
    })
    const response = await settle(() => handleDataAction(streamedRequest(cut), ADMIN))
    expect(response.headers.get('Location')).toBe('/settings/data')
    await vi.waitFor(async () => expect(await storedImports()).toEqual([]))
    expect(queued).toEqual([])
  })

  it('does not crash the process when a skipped part is cut short by a broken body', async () => {
    const body = multipartStream([filePart('archive', 'notes.txt', 'not an archive, cut')], false)
    const response = await settle(() => handleDataAction(streamedRequest(body), ADMIN))
    expect(response.headers.get('Location')).toBe('/settings/data')
    expect(await storedImports()).toEqual([])
    expect(queued).toEqual([])
  })

  it('refuses an archive whose body ends before its closing boundary, deleting what was stored', async () => {
    const body = multipartStream([filePart('archive', 'backup.unitae', 'PK 3 4 complete archive bytes')], false)
    const response = await settle(() => handleDataAction(streamedRequest(body), ADMIN))
    expect(response.headers.get('Location')).toBe('/settings/data')
    await vi.waitFor(async () => expect(await storedImports()).toEqual([]))
    expect(queued).toEqual([])
  })

  it('refuses a body whose multipart header has no boundary, with no 500', async () => {
    const body = multipartStream([filePart('archive', 'backup.unitae', 'PK')])
    const request = new Request(URL, {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data' },
      body,
      duplex: 'half',
    } as RequestInit)
    const response = await settle(() => handleDataAction(request, ADMIN))
    expect(response.headers.get('Location')).toBe('/settings/data')
    expect(queued).toEqual([])
  })

  it('answers with the page, and stores nothing, when the storage fails', async () => {
    // A file where the congregation's folder should be: the store cannot create its folder.
    await rm(join(storageRoot, '1'), { recursive: true, force: true })
    await writeFile(join(storageRoot, '1'), 'not a folder')
    try {
      const response = await settle(() => handleDataAction(upload('backup.unitae'), ADMIN))
      expect(response.headers.get('Location')).toBe('/settings/data')
      expect(queued).toEqual([])
    } finally {
      await rm(join(storageRoot, '1'), { force: true })
    }
  })

  it('refuses an archive over its cap, with nothing stored', async () => {
    const body = multipartStream([filePart('archive', 'backup.unitae', 'x'.repeat(5000))])
    const outcome = await storeArchive(streamedRequest(body), '1/imports/over-cap.unitae', 1, 100)
    expect(outcome).toEqual({ status: 'refused', reason: 'too-large' })
    expect(await storedImports()).toEqual([])
  })
})

describe('handleDataAction', () => {
  it('starts an export with the chosen content and follows its progress', async () => {
    const response = await settle(() => handleDataAction(post({ intent: 'export', includeFiles: 'on' }), EXPORTER))
    expect(queued).toEqual([
      {
        name: 'export',
        data: {
          type: 'export',
          congregationId: 1,
          userId: 8,
          options: { includeFiles: true, includeAuditLogs: false },
        },
      },
    ])
    expect(response.headers.get('Location')).toBe('/settings/data?export=6a1f2c3d-0000-4000-8000-000000000081')
  })

  it('starts no export for a caller who cannot export', async () => {
    const response = await settle(() => handleDataAction(post({ intent: 'export' }), { ...ADMIN, canExport: false }))
    expect(queued).toEqual([])
    expect(response.headers.get('Location')).toBe('/settings/data')
  })

  it('starts the import of an archive whose check passed for the caller', async () => {
    checks.set('6a1f2c3d-0000-4000-8000-0000000000c1', passedCheck(`1/imports/${ARCHIVE}.unitae`))
    const response = await settle(() =>
      handleDataAction(
        post({ intent: 'confirm-import', archive: ARCHIVE, check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
        ADMIN,
      ),
    )
    expect(queued.map(job => job.data.storageKey)).toEqual([`1/imports/${ARCHIVE}.unitae`])
    expect(response.headers.get('Location')).toBe('/settings/data?importJob=6a1f2c3d-0000-4000-8000-000000000081')
  })

  it('refuses to import an archive whose check was never made', async () => {
    const response = await settle(() =>
      handleDataAction(post({ intent: 'confirm-import', archive: ARCHIVE, check: 'unknown' }), ADMIN),
    )
    expect(queued).toEqual([])
    expect(response.headers.get('Location')).toBe(`/settings/data?import=${ARCHIVE}&check=unknown`)
  })

  it('refuses to import with no check id at all', async () => {
    const response = await settle(() => handleDataAction(post({ intent: 'confirm-import', archive: ARCHIVE }), ADMIN))
    expect(queued).toEqual([])
    expect(response.headers.get('Location')).toBe(`/settings/data?import=${ARCHIVE}&check=`)
  })

  it('refuses to import when the check failed', async () => {
    checks.set('6a1f2c3d-0000-4000-8000-0000000000c1', {
      ...passedCheck(`1/imports/${ARCHIVE}.unitae`),
      returnvalue: null,
      failedReason: 'boom',
      getState: async () => 'failed',
    })
    await settle(() =>
      handleDataAction(
        post({ intent: 'confirm-import', archive: ARCHIVE, check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
        ADMIN,
      ),
    )
    expect(queued).toEqual([])
  })

  it('refuses to import an archive with a check made for another archive', async () => {
    checks.set(
      '6a1f2c3d-0000-4000-8000-0000000000c1',
      passedCheck(`1/imports/6f1c2b0e-0000-4000-8000-000000000000.unitae`),
    )
    await settle(() =>
      handleDataAction(
        post({ intent: 'confirm-import', archive: ARCHIVE, check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
        ADMIN,
      ),
    )
    expect(queued).toEqual([])
  })

  it('refuses to import with a check of another account', async () => {
    checks.set('6a1f2c3d-0000-4000-8000-0000000000c1', {
      ...passedCheck(`1/imports/${ARCHIVE}.unitae`),
      data: { ...CHECK_DATA, userId: 99 },
    })
    await settle(() =>
      handleDataAction(
        post({ intent: 'confirm-import', archive: ARCHIVE, check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
        ADMIN,
      ),
    )
    expect(queued).toEqual([])
  })

  it('starts no import for a caller who cannot import', async () => {
    checks.set('6a1f2c3d-0000-4000-8000-0000000000c1', passedCheck(`1/imports/${ARCHIVE}.unitae`))
    await settle(() =>
      handleDataAction(
        post({ intent: 'confirm-import', archive: ARCHIVE, check: '6a1f2c3d-0000-4000-8000-0000000000c1' }),
        EXPORTER,
      ),
    )
    expect(queued).toEqual([])
  })

  it('reads no upload from a caller who cannot import', async () => {
    const response = await settle(() => handleDataAction(upload('backup.unitae'), EXPORTER))
    expect(await storedImports()).toEqual([])
    expect(response.headers.get('Location')).toBe('/settings/data')
  })

  it('stores an uploaded archive whole and queues its check in the worker, opening the page on that check', async () => {
    const response = await settle(() => handleDataAction(upload('backup.unitae'), ADMIN))
    const check = queued.find(job => job.name === 'check')
    const storageKey = check?.data.storageKey as string
    expect(check).toMatchObject({ data: { congregationId: 1, userId: 7 } })
    expect(storageKey).toMatch(UPLOADED_KEY)
    expect((await getFileBuffer(storageKey))?.equals(ARCHIVE_BYTES)).toBe(true)
    const archive = storageKey.slice('1/imports/'.length, -'.unitae'.length)
    expect(response.headers.get('Location')).toBe(
      `/settings/data?import=${archive}&check=6a1f2c3d-0000-4000-8000-0000000000c1`,
    )
  })

  it('refuses a file that is not an archive before anything is stored or checked', async () => {
    const notArchive = await settle(() => handleDataAction(upload('backup.zip'), ADMIN))
    expect(await storedImports()).toEqual([])
    expect(queued).toEqual([])
    expect(notArchive.headers.get('Location')).toBe('/settings/data')
  })
})

describe('importStorageKey', () => {
  it('keeps an archive id inside the congregation’s folder', () => {
    expect(importStorageKey(1, ARCHIVE)).toBe(`1/imports/${ARCHIVE}.unitae`)
  })

  it('refuses anything but an id the server mints', () => {
    expect(importStorageKey(1, null)).toBeNull()
    expect(importStorageKey(1, '../2/imports/x')).toBeNull()
    expect(importStorageKey(1, `${ARCHIVE}/..`)).toBeNull()
  })
})
