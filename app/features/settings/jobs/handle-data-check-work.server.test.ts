import JsZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { SUPPORTED_ARCHIVE_VERSIONS } from '../server/data-transfer.type'

// The archive check runs in the worker, where no locale is set: the warnings it reports must be written in the
// language of the account that uploaded the archive, whatever the process default is.

vi.mock('~/shared/infra/db.server', () => {
  const empty = { findMany: async () => [] }
  const scoped = { territory: empty, territoryKind: empty, setting: empty }
  return {
    unscopedDb: { userAccount: empty },
    withScope: async (_congregationId: number, run: (db: typeof scoped) => Promise<unknown>) => run(scoped),
  }
})
vi.mock('~/shared/infra/file-storage.server', () => ({
  getFileBuffer: vi.fn(async () => archive),
}))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

const { handleDataCheckWork } = await import('./handle-data-check-work.server')

const KEY = '1/imports/6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f.unitae'
const PASSWORDS_FR = 'Les mots de passe ne sont pas importés : chacun en choisira un nouveau après l’import.'
const PASSWORDS_EN = 'Passwords are not imported: everyone will choose a new one after the import.'

let archive: Buffer

async function checkIn(locale: string): Promise<string[]> {
  const job = { id: 'check-1', data: { congregationId: 1, userId: 7, storageKey: KEY, locale } }
  const summary = await handleDataCheckWork(job as never)
  return summary.warnings
}

describe('handleDataCheckWork', () => {
  it('writes the warnings in the uploader’s language, not the process default', async () => {
    const zip = new JsZip()
    zip.file('manifest.json', JSON.stringify({ version: SUPPORTED_ARCHIVE_VERSIONS.at(-1), entityCounts: {} }))
    archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })

    expect(await checkIn('en')).toContain(PASSWORDS_EN)
    expect(await checkIn('fr')).toContain(PASSWORDS_FR)
  })
})
