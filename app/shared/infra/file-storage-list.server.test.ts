import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// An S3 that lists two objects a page, by prefix.
const objects = vi.hoisted(() => new Map<string, Date>())
vi.mock('@aws-sdk/client-s3', async importOriginal => {
  const actual = await importOriginal<typeof import('@aws-sdk/client-s3')>()
  class FakeS3Client {
    async send(command: { input: { Prefix?: string; ContinuationToken?: string } }) {
      if (!(command instanceof actual.ListObjectsV2Command)) throw new Error('unexpected S3 command')
      const { Prefix = '', ContinuationToken } = command.input
      const all = [...objects].filter(([key]) => key.startsWith(Prefix))
      const from = Number(ContinuationToken ?? 0)
      const page = all.slice(from, from + 2)
      const more = from + 2 < all.length
      return {
        Contents: page.length > 0 ? page.map(([Key, LastModified]) => ({ Key, LastModified })) : undefined,
        IsTruncated: more,
        NextContinuationToken: more ? String(from + 2) : undefined,
      }
    }
  }
  return { ...actual, S3Client: FakeS3Client }
})

let root: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'unitae-list-test-'))
  objects.clear()
  vi.resetModules()
  vi.stubEnv('UNITAE_STORAGE_PATH', root)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.rm(root, { recursive: true, force: true })
})

describe('listFiles', () => {
  it('lists a local folder, without the content-type files beside each file', async () => {
    vi.stubEnv('S3_ENDPOINT', '')
    const { listFiles, uploadFile } = await import('./file-storage.server')
    await uploadFile('42/exports/a.unitae', Buffer.from('a'), 'application/zip')
    await uploadFile('42/imports/b.unitae', Buffer.from('b'), 'application/zip')

    const files = await listFiles(42, 'exports')

    expect(files.map(file => file.key)).toEqual(['42/exports/a.unitae'])
    expect(Date.now() - (files[0]?.modifiedAt.getTime() ?? 0)).toBeLessThan(60_000)
    expect(await listFiles(43, 'exports')).toEqual([])
  })

  it('reads every page of an S3 listing', async () => {
    vi.stubEnv('S3_ENDPOINT', 'http://s3.test')
    const at = new Date('2026-01-01T00:00:00Z')
    for (const name of ['a', 'b', 'c', 'd', 'e']) objects.set(`42/exports/${name}.unitae`, at)
    objects.set('420/exports/z.unitae', at)
    const { listFiles } = await import('./file-storage.server')

    const files = await listFiles(42, 'exports')

    expect(files.map(file => file.key)).toEqual(['a', 'b', 'c', 'd', 'e'].map(name => `42/exports/${name}.unitae`))
    expect(files[4]?.modifiedAt).toEqual(at)
  })
})
