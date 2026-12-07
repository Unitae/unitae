import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Streamed uploads: the bytes are counted as they arrive, a stream over its cap is refused, and nothing is left
// stored after a refusal or a failure. Each backend is loaded on its own, as the driver is chosen at import time.
// Every test writes under its own key, so one test's leftovers can never make another pass.

const { objects, uploads, failures } = vi.hoisted(() => ({
  objects: new Map<string, Buffer>(),
  uploads: new Map<string, { key: string; parts: Map<number, Buffer> }>(),
  failures: { abort: false },
}))

// A stand-in S3 that keeps what the commands write (single objects and multipart uploads), so the tests read it back.
vi.mock('@aws-sdk/client-s3', async importOriginal => {
  const actual = await importOriginal<typeof import('@aws-sdk/client-s3')>()
  let uploadCount = 0
  // A real client (its configuration is what the upload reads), whose requests never leave the process.
  class FakeS3Client extends actual.S3Client {
    async send(raw: unknown): Promise<never> {
      await Promise.resolve()
      const command = raw as object
      const input = (command as { input: Record<string, unknown> }).input
      if (command instanceof actual.PutObjectCommand) {
        objects.set(input.Key as string, Buffer.from(input.Body as Uint8Array))
        return {} as never
      }
      if (command instanceof actual.DeleteObjectCommand) {
        objects.delete(input.Key as string)
        return {} as never
      }
      if (command instanceof actual.GetObjectCommand) {
        const bytes = objects.get(input.Key as string)
        if (!bytes) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' })
        return {
          Body: { transformToByteArray: async () => new Uint8Array(bytes) },
          ContentType: 'application/zip',
        } as never
      }
      if (command instanceof actual.CreateMultipartUploadCommand) {
        const uploadId = `upload-${++uploadCount}`
        uploads.set(uploadId, { key: input.Key as string, parts: new Map() })
        return { UploadId: uploadId } as never
      }
      if (command instanceof actual.UploadPartCommand) {
        const upload = uploads.get(input.UploadId as string)
        if (!upload) throw new Error('unknown upload')
        upload.parts.set(input.PartNumber as number, Buffer.from(input.Body as Uint8Array))
        return { ETag: `"etag-${input.PartNumber}"` } as never
      }
      if (command instanceof actual.CompleteMultipartUploadCommand) {
        const upload = uploads.get(input.UploadId as string)
        if (!upload) throw new Error('unknown upload')
        // The object is the parts in the order the completion lists them.
        const listed = (input.MultipartUpload as { Parts: { PartNumber: number }[] }).Parts
        objects.set(upload.key, Buffer.concat(listed.map(part => upload.parts.get(part.PartNumber) as Buffer)))
        uploads.delete(input.UploadId as string)
        return {} as never
      }
      if (command instanceof actual.AbortMultipartUploadCommand) {
        if (failures.abort) throw new Error('AbortMultipartUpload refused')
        uploads.delete(input.UploadId as string)
        return {} as never
      }
      throw new Error(`unexpected S3 command ${(command as object).constructor.name}`)
    }
  }
  return { ...actual, S3Client: FakeS3Client }
})

const MB = 1024 * 1024
const keyFor = (label: string) => `42/stream/${label}-${crypto.randomUUID()}.unitae`
const chunks = (...parts: string[]) => Readable.from(parts.map(part => Buffer.from(part)))
/** A distinct byte per position, so a reordered or shifted part shows in the stored bytes. */
function patterned(size: number): Buffer {
  const bytes = Buffer.alloc(size)
  for (let index = 0; index < size; index++) bytes[index] = index % 251
  return bytes
}
const inChunks = (bytes: Buffer, size = 64 * 1024) =>
  Readable.from(
    Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size)),
  )

let testDir: string

beforeAll(async () => {
  testDir = await fs.mkdtemp(path.join(os.tmpdir(), 'unitae-stream-test-'))
})

afterAll(async () => {
  await fs.rm(testDir, { recursive: true, force: true })
})

beforeEach(() => {
  objects.clear()
  uploads.clear()
  failures.abort = false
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
    const key = keyFor('local-whole')

    const stored = await uploadFileStream(key, chunks('abc', 'def'), 'application/zip', 100)

    expect(stored).toBe(6)
    expect((await getFileBuffer(key))?.toString()).toBe('abcdef')
    expect((await getFile(key))?.contentType).toBe('application/zip')
  })

  it('refuses a stream over its cap and leaves nothing stored', async () => {
    const { uploadFileStream, getFile, getFileBuffer, UploadTooLargeError } = await import('./file-storage.server')
    const key = keyFor('local-over')

    await expect(
      uploadFileStream(key, chunks('x'.repeat(60), 'y'.repeat(60)), 'application/zip', 100),
    ).rejects.toBeInstanceOf(UploadTooLargeError)

    expect(await getFileBuffer(key)).toBeNull()
    expect(await getFile(key)).toBeNull()
    await expect(fs.access(path.join(testDir, `${key}.meta`))).rejects.toThrow()
  })

  it('stops an endless stream once it passes the cap', async () => {
    const { uploadFileStream, getFileBuffer, UploadTooLargeError } = await import('./file-storage.server')
    const key = keyFor('local-endless')
    const endless = new Readable({
      read() {
        this.push(Buffer.alloc(MB))
      },
    })

    await expect(uploadFileStream(key, endless, 'application/zip', 3 * MB)).rejects.toBeInstanceOf(UploadTooLargeError)
    expect(await getFileBuffer(key)).toBeNull()
  })

  it('leaves nothing stored when the stream fails part way', async () => {
    const { uploadFileStream, getFileBuffer } = await import('./file-storage.server')
    const key = keyFor('local-broken')
    const broken = new Readable({
      read() {
        this.push(Buffer.from('partial'))
        this.destroy(new Error('client went away'))
      },
    })

    await expect(uploadFileStream(key, broken, 'application/zip', 100)).rejects.toThrow('client went away')

    expect(await getFileBuffer(key)).toBeNull()
  })
})

describe('uploadFileStream — S3 driver', () => {
  beforeEach(() => {
    vi.stubEnv('S3_ENDPOINT', 'https://s3.example.test')
  })

  it('stores a stream whole in the bucket and reports how many bytes it stored', async () => {
    const { uploadFileStream, getFileBuffer } = await import('./file-storage.server')
    const key = keyFor('s3-whole')

    const stored = await uploadFileStream(key, chunks('abc', 'def'), 'application/zip', 100)

    expect(stored).toBe(6)
    expect((await getFileBuffer(key))?.toString()).toBe('abcdef')
  })

  it('stores 12 MB in parts, in order, under a 20 MB cap', async () => {
    const { uploadFileStream, getFileBuffer } = await import('./file-storage.server')
    const key = keyFor('s3-multipart')
    const bytes = patterned(12 * MB)

    const stored = await uploadFileStream(key, inChunks(bytes), 'application/zip', 20 * MB)

    expect(stored).toBe(12 * MB)
    expect((await getFileBuffer(key))?.equals(bytes)).toBe(true)
    expect(uploads.size).toBe(0)
  })

  it('refuses 12 MB over an 11 MB cap: no object and no open multipart upload are left', async () => {
    const { uploadFileStream, UploadTooLargeError } = await import('./file-storage.server')
    const key = keyFor('s3-over-multipart')

    await expect(
      uploadFileStream(key, inChunks(patterned(12 * MB)), 'application/zip', 11 * MB),
    ).rejects.toBeInstanceOf(UploadTooLargeError)

    expect(objects.has(key)).toBe(false)
    expect(uploads.size).toBe(0)
  })

  it('still refuses as too large when the cleanup of the multipart upload fails too', async () => {
    const { uploadFileStream, UploadTooLargeError } = await import('./file-storage.server')
    const key = keyFor('s3-over-abort-fails')
    failures.abort = true

    await expect(
      uploadFileStream(key, inChunks(patterned(12 * MB)), 'application/zip', 11 * MB),
    ).rejects.toBeInstanceOf(UploadTooLargeError)
    expect(objects.has(key)).toBe(false)
  })

  it('stops an endless stream once it passes the cap, without holding it whole', async () => {
    const { uploadFileStream, UploadTooLargeError } = await import('./file-storage.server')
    const key = keyFor('s3-endless')
    const endless = new Readable({
      read() {
        this.push(Buffer.alloc(MB))
      },
    })

    await expect(uploadFileStream(key, endless, 'application/zip', 6 * MB)).rejects.toBeInstanceOf(UploadTooLargeError)
    expect(objects.has(key)).toBe(false)
    expect(uploads.size).toBe(0)
  })
})
