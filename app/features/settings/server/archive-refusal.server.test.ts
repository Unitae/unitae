import JsZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { declareUncompressedSize } from '~/tests/helpers/zip-archive'
import { isArchiveRefusal } from './ndjson-archive'

// Archives over the limits are refused before the database is touched: the database is replaced by one that fails
// on any use, so a refusal that comes after a write would surface as that failure instead.

const { stored } = vi.hoisted(() => ({ stored: { buffer: null as Buffer | null } }))

const databaseTouched = () => {
  throw new Error('database touched before the archive was refused')
}

vi.mock('~/shared/infra/db.server', () => ({
  unscopedDb: new Proxy({}, { get: databaseTouched }),
  withScope: databaseTouched,
}))
vi.mock('~/shared/infra/file-storage.server', () => ({
  getFileBuffer: vi.fn(() => Promise.resolve(stored.buffer)),
  buildStorageKey: (congregationId: number, feature: string, filename: string) =>
    `${congregationId}/${feature}/${filename}`,
}))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

const { validateImport } = await import('./validate-congregation-import.server')
const { runImport } = await import('./import-congregation.server')

const KEY = '1/imports/6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f.unitae'
const THREE_GIB = 3 * 1024 * 1024 * 1024
const SIZE_PATTERN = /size/
const DECLARED_SIZE_PATTERN = /declared size/

/** A real archive with a manifest and one data file, as an export writes them. */
function archiveWith(manifest: object): Promise<Buffer> {
  const zip = new JsZip()
  zip.file('manifest.json', JSON.stringify(manifest))
  zip.file('data/territories.ndjson', '{"number":"1"}\n')
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

const job = {
  id: 'import-1',
  data: { type: 'import', congregationId: 1, userId: 7, storageKey: KEY },
  updateProgress: () => Promise.resolve(),
}

describe('validateImport refuses an archive over the limits', () => {
  it('refuses an archive whose headers claim more than the size limit, before reading any data', async () => {
    stored.buffer = declareUncompressedSize(await archiveWith({ version: '2.14', entityCounts: {} }), THREE_GIB)

    const refusal = await validateImport(KEY, 1).catch(error => error)
    expect(isArchiveRefusal(refusal.message)).toBe(true)
    expect(refusal.message).toMatch(SIZE_PATTERN)
  })

  it('refuses a file that is not a zip as a refusal of the archive', async () => {
    stored.buffer = Buffer.from('not an archive at all')

    const refusal = await validateImport(KEY, 1).catch(error => error)
    expect(isArchiveRefusal(refusal.message)).toBe(true)
  })
})

describe('runImport refuses an archive over the limits before any write', () => {
  it('refuses an archive whose headers claim more than the size limit', async () => {
    stored.buffer = declareUncompressedSize(await archiveWith({ version: '2.14', entityCounts: {} }), THREE_GIB)

    const refusal = await runImport(job as never).catch(error => error)
    expect(isArchiveRefusal(refusal.message)).toBe(true)
  })

  it('refuses an entry that inflates past its declared size while the manifest is read', async () => {
    const zip = new JsZip()
    zip.file('manifest.json', JSON.stringify({ version: '2.14', entityCounts: {} }) + ' '.repeat(4 * 1024 * 1024))
    stored.buffer = declareUncompressedSize(
      await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
      100,
    )

    const refusal = await runImport(job as never).catch(error => error)
    expect(isArchiveRefusal(refusal.message)).toBe(true)
    expect(refusal.message).toMatch(DECLARED_SIZE_PATTERN)
  })
})
