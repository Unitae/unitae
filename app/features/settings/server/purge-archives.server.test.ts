import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// On the real local storage, in a folder of its own.
delete process.env.S3_ENDPOINT
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'unitae-purge-test-'))
process.env.UNITAE_STORAGE_PATH = root
const { purgeExpiredArchives } = await import('./purge-archives.server')
const { getFileBuffer, uploadFile } = await import('~/shared/infra/file-storage.server')

const NOW = new Date('2026-12-21T03:00:00Z')
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const id = (n: number) => `6a1f2c3d-0000-4000-8000-${String(n).padStart(12, '0')}`

async function store(key: string, age: number) {
  await uploadFile(key, Buffer.from('x'), 'application/zip')
  const at = new Date(NOW.getTime() - age)
  await fs.utimes(path.join(root, key), at, at)
  return key
}
const kept = async (key: string) => (await getFileBuffer(key)) != null

beforeAll(() => fs.mkdir(root, { recursive: true }))
afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true })
  delete process.env.UNITAE_STORAGE_PATH
})

describe('purgeExpiredArchives', () => {
  it('deletes exports after 30 days and uploads after one, and nothing else', async () => {
    const oldExport = await store(`42/exports/${id(1)}.unitae`, 30 * DAY + HOUR)
    const recentExport = await store(`42/exports/${id(2)}.unitae`, 30 * DAY - HOUR)
    const oldUpload = await store(`42/imports/${id(3)}.unitae`, DAY + HOUR)
    const recentUpload = await store(`42/imports/${id(4)}.unitae`, DAY - HOUR)
    // Not archives the app made, a board document, and other congregations' files (one whose id starts the same).
    const others = [
      await store('42/exports/by-hand.unitae', 400 * DAY),
      await store(`42/exports/${id(5)}.pdf`, 400 * DAY),
      await store(`42/board/${id(6)}.unitae`, 400 * DAY),
      await store(`4/exports/${id(7)}.unitae`, 400 * DAY),
      await store(`420/exports/${id(8)}.unitae`, 400 * DAY),
    ]

    expect(await purgeExpiredArchives(42, NOW)).toEqual({ exports: 1, imports: 1 })

    expect(await kept(oldExport)).toBe(false)
    expect(await kept(oldUpload)).toBe(false)
    expect(await Promise.all([recentExport, recentUpload, ...others].map(kept))).toEqual(Array(7).fill(true))
  })

  it('does nothing for a congregation that never made an archive', async () => {
    expect(await purgeExpiredArchives(77, NOW)).toEqual({ exports: 0, imports: 0 })
  })
})
