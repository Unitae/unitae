import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Streamed uploads: the bytes are counted as they arrive, a stream over its cap is refused, and nothing is left
// stored after a refusal or a failure. Each backend is loaded on its own, as the driver is chosen at import time.

const { objects } = vi.hoisted(() => ({ objects: new Map<string, Buffer>() }))

// A stand-in S3 client: it keeps the objects the commands write, so the tests read what was stored.
vi.mock('@aws-sdk/client-s3', async importOriginal => {
  const actual = await importOriginal<typeof import('@aws-sdk/client-s3')>()
  // A real client (its configuration is what the upload reads), whose requests never leave the process.
  class FakeS3Client extends actual.S3Client {
    async send(raw: unknown): Promise<never> {
      await Promise.resolve()
      const command = raw as object
      const input = (command as { input: { Key: string; Body?: Uint8Array } }).input
      if (command instanceof actual.PutObjectCommand) {
        objects.set(input.Key, Buffer.from(input.Body as Uint8Array))
        return {} as never
      }
      if (command instanceof actual.DeleteObjectCommand) {
        objects.delete(input.Key)
        return {} as never
      }
      if (command instanceof actual.GetObjectCommand) {
        const bytes = objects.get(input.Key)
        if (!bytes) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' })
        return {
          Body: { transformToByteArray: async () => new Uint8Array(bytes) },
          ContentType: 'application/zip',
        } as never
      }
      throw new Error(`unexpected S3 command ${command.constructor.name}`)
    }
  }
  return { ...actual, S3Client: FakeS3Client }
})

const ARCHIVE_KEY = '42/imports/6f1c2b0e-8d4a-4e8b-9c3f-1a2b3c4d5e6f.unitae'
const chunks = (...parts: string[]) => Readable.from(parts.map(part => Buffer.from(part)))

let testDir: string

beforeAll(async () => {
  testDir = await fs.mkdtemp(path.join(os.tmpdir(), 'unitae-stream-test-'))
})

afterAll(async () => {
  await fs.rm(testDir, { recursive: true, force: true })
})

beforeEach(() => {
  objects.clear()
  vi.resetModules()
  vi.unstubAllEnvs()
})

describe('uploadFileStream — local driver', () => {
  beforeEach(() => {
    vi.stubEnv('S3_ENDPOINT', '')
    vi.stubEnv('UNITAE_STORAGE_PATH', testDir)
  })

  it('stores a stream whole and reports how many bytes it stored', async () => {
    const { uploadFileStream, getFileBuffer, getFile } = await import('./file-storage.server')

    const stored = await uploadFileStream(ARCHIVE_KEY, chunks('abc', 'def'), 'application/zip', 100)

    expect(stored).toBe(6)
    expect((await getFileBuffer(ARCHIVE_KEY))?.toString()).toBe('abcdef')
    expect((await getFile(ARCHIVE_KEY))?.contentType).toBe('application/zip')
  })

  it('refuses a stream over its cap and leaves nothing stored', async () => {
    const { uploadFileStream, getFile, getFileBuffer } = await import('./file-storage.server')
    const { UploadTooLargeError } = await import('./file-storage.server')

    await expect(
      uploadFileStream(ARCHIVE_KEY, chunks('x'.repeat(60), 'y'.repeat(60)), 'application/zip', 100),
    ).rejects.toBeInstanceOf(UploadTooLargeError)

    expect(await getFileBuffer(ARCHIVE_KEY)).toBeNull()
    expect(await getFile(ARCHIVE_KEY)).toBeNull()
    await expect(fs.access(path.join(testDir, `${ARCHIVE_KEY}.meta`))).rejects.toThrow()
  })

  it('leaves nothing stored when the stream fails part way', async () => {
    const { uploadFileStream, getFileBuffer } = await import('./file-storage.server')
    const broken = new Readable({
      read() {
        this.push(Buffer.from('partial'))
        this.destroy(new Error('client went away'))
      },
    })

    await expect(uploadFileStream(ARCHIVE_KEY, broken, 'application/zip', 100)).rejects.toThrow('client went away')

    expect(await getFileBuffer(ARCHIVE_KEY)).toBeNull()
  })
})

describe('uploadFileStream — S3 driver', () => {
  beforeEach(() => {
    vi.stubEnv('S3_ENDPOINT', 'https://s3.example.test')
  })

  it('stores a stream whole in the bucket and reports how many bytes it stored', async () => {
    const { uploadFileStream, getFileBuffer } = await import('./file-storage.server')

    const stored = await uploadFileStream(ARCHIVE_KEY, chunks('abc', 'def'), 'application/zip', 100)

    expect(stored).toBe(6)
    expect((await getFileBuffer(ARCHIVE_KEY))?.toString()).toBe('abcdef')
  })

  it('refuses a stream over its cap without storing anything', async () => {
    const { uploadFileStream, UploadTooLargeError } = await import('./file-storage.server')

    await expect(
      uploadFileStream(ARCHIVE_KEY, chunks('x'.repeat(60), 'y'.repeat(60)), 'application/zip', 100),
    ).rejects.toBeInstanceOf(UploadTooLargeError)

    expect(objects.has(ARCHIVE_KEY)).toBe(false)
  })
})
