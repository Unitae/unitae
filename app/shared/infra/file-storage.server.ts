import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import logger from './logger.server'

const useS3 = Boolean(process.env.S3_ENDPOINT)
const LOCAL_STORAGE_ROOT = path.resolve(process.env.UNITAE_STORAGE_PATH ?? 'content/uploads')

// --- S3 driver (lazy-loaded to avoid import errors when not used) ---

/** The S3 client of the instance's storage (S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY). */
export async function getS3Client() {
  const { S3Client } = await import('@aws-sdk/client-s3')
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? 'auto',
    credentials:
      process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY
        ? {
            accessKeyId: process.env.S3_ACCESS_KEY,
            secretAccessKey: process.env.S3_SECRET_KEY,
          }
        : undefined,
    forcePathStyle: true,
  })
}

const BUCKET = process.env.S3_BUCKET ?? 'unitae'

async function s3Upload(key: string, body: ArrayBuffer | Buffer | Uint8Array, contentType: string): Promise<void> {
  const { PutObjectCommand } = await import('@aws-sdk/client-s3')
  const s3 = await getS3Client()
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: body instanceof ArrayBuffer ? new Uint8Array(body) : body,
      ContentType: contentType,
    }),
  )
}

/**
 * Uploads a stream to S3 in parts (a few of them in memory at a time, never the whole body). When the upload fails,
 * lib-storage's `done()` aborts its own multipart upload; if that abort is refused, the error surfaces here and the
 * upload id is logged so the open upload can be removed by hand.
 */
async function s3UploadStream(key: string, body: Readable, contentType: string): Promise<void> {
  const { Upload } = await import('@aws-sdk/lib-storage')
  const s3 = await getS3Client()
  const upload = new Upload({ client: s3, params: { Bucket: BUCKET, Key: key, Body: body, ContentType: contentType } })
  try {
    await upload.done()
  } catch (error) {
    logger.error('S3 upload failed', { key, uploadId: upload.uploadId, error })
    throw error
  }
}

async function s3GetFile(key: string): Promise<{ body: ReadableStream; contentType: string } | null> {
  const { GetObjectCommand } = await import('@aws-sdk/client-s3')
  const s3 = await getS3Client()
  try {
    const response = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
    if (!response.Body) return null
    return {
      body: response.Body.transformToWebStream(),
      contentType: response.ContentType ?? 'application/octet-stream',
    }
  } catch (error: unknown) {
    const code = (error as { name?: string })?.name
    if (code === 'NoSuchKey' || code === 'NotFound') return null
    throw error
  }
}

async function s3GetFileBuffer(key: string): Promise<Buffer | null> {
  const { GetObjectCommand } = await import('@aws-sdk/client-s3')
  const s3 = await getS3Client()
  try {
    const response = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
    if (!response.Body) return null
    const bytes = await response.Body.transformToByteArray()
    return Buffer.from(bytes)
  } catch (error: unknown) {
    const code = (error as { name?: string })?.name
    if (code === 'NoSuchKey' || code === 'NotFound') return null
    throw error
  }
}

async function s3Delete(key: string): Promise<void> {
  const { DeleteObjectCommand } = await import('@aws-sdk/client-s3')
  const s3 = await getS3Client()
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }))
  } catch (error) {
    logger.error(`Failed to delete file from S3: ${key}`, { error })
  }
}

async function s3List(prefix: string): Promise<StoredFile[]> {
  const { ListObjectsV2Command } = await import('@aws-sdk/client-s3')
  const s3 = await getS3Client()
  const files: StoredFile[] = []
  let next: string | undefined
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: next }))
    for (const object of page.Contents ?? []) {
      if (object.Key && object.LastModified) files.push({ key: object.Key, modifiedAt: object.LastModified })
    }
    next = page.IsTruncated ? page.NextContinuationToken : undefined
  } while (next)
  return files
}

// --- Local filesystem driver ---

/**
 * Thrown when a storage key resolves outside the storage root (path traversal
 * or absolute-path injection). A distinct type — not a generic `Error` — so
 * callers and error tracking can tell a security-relevant containment breach
 * apart from an ordinary IO failure (`instanceof` / `code`) instead of
 * string-matching the message. Deliberately not an `AppError`: it must not map
 * to a friendly 4xx that would confirm the probe — an unhandled 500 is correct.
 */
export class StorageKeyError extends Error {
  readonly code = 'STORAGE_KEY_OUTSIDE_ROOT'

  constructor(key: string) {
    super(`Invalid storage key: resolves outside storage root: ${key}`)
    this.name = 'StorageKeyError'
  }
}

function localPath(key: string): string {
  // Resolve (normalising any `..`) and assert the result stays within the
  // storage root — blocks path traversal and absolute-path injection. This is
  // a defense-in-depth backstop; callers handling untrusted keys should reject
  // them earlier (e.g. isOwnedImportKey in the import flow). The `+ path.sep`
  // is load-bearing: a bare startsWith would also accept a sibling like
  // `${LOCAL_STORAGE_ROOT}-evil`.
  const resolved = path.resolve(LOCAL_STORAGE_ROOT, key)
  if (resolved !== LOCAL_STORAGE_ROOT && !resolved.startsWith(LOCAL_STORAGE_ROOT + path.sep)) {
    throw new StorageKeyError(key)
  }
  return resolved
}

/**
 * Resolves the on-disk path for a key, logging and returning `null` when the
 * key is rejected by the containment guard. Keeps the read/delete paths uniform
 * so a traversal probe reaching the storage layer directly always leaves a
 * trace (the route layer rejects earlier, but this is the backstop) instead of
 * being swallowed as a silent not-found.
 */
function safeLocalPath(key: string, operation: string): string | null {
  try {
    return localPath(key)
  } catch (error) {
    if (error instanceof StorageKeyError) {
      logger.warn(`Storage ${operation}: rejected key resolving outside root: ${key}`, { error })
      return null
    }
    throw error
  }
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

function metaPath(key: string): string {
  return `${localPath(key)}.meta`
}

async function localUpload(key: string, body: ArrayBuffer | Buffer | Uint8Array, contentType: string): Promise<void> {
  const filePath = localPath(key)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const buffer = body instanceof ArrayBuffer ? Buffer.from(body) : Buffer.from(body)
  await fs.writeFile(filePath, buffer)
  await fs.writeFile(metaPath(key), contentType, 'utf-8')
}

async function localUploadStream(key: string, body: Readable, contentType: string): Promise<void> {
  const filePath = localPath(key)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await pipeline(body, createWriteStream(filePath))
  await fs.writeFile(metaPath(key), contentType, 'utf-8')
}

async function localGetFile(key: string): Promise<{ body: ReadableStream; contentType: string } | null> {
  const filePath = safeLocalPath(key, 'read')
  if (filePath === null) return null

  try {
    await fs.access(filePath)
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }

  let contentType = 'application/octet-stream'
  try {
    contentType = await fs.readFile(`${filePath}.meta`, 'utf-8')
  } catch {
    // Pas de fichier .meta, on utilise le type par défaut
  }

  const nodeStream = Readable.toWeb(Readable.from(await fs.readFile(filePath))) as ReadableStream
  return { body: nodeStream, contentType }
}

async function localGetFileBuffer(key: string): Promise<Buffer | null> {
  const filePath = safeLocalPath(key, 'read')
  if (filePath === null) return null

  try {
    return await fs.readFile(filePath)
  } catch (error) {
    // A genuine missing file is a normal not-found; anything else (EACCES,
    // EISDIR, corruption) is surfaced rather than hidden as a null.
    if (isNotFound(error)) return null
    throw error
  }
}

async function localDelete(key: string): Promise<void> {
  const filePath = safeLocalPath(key, 'delete')
  if (filePath === null) return

  try {
    await fs.unlink(filePath)
  } catch (error) {
    if (!isNotFound(error)) {
      logger.error(`Failed to delete local file: ${key}`, { error })
    }
  }
  try {
    await fs.unlink(`${filePath}.meta`)
  } catch {
    // Le fichier .meta peut ne pas exister
  }
}

async function localList(prefix: string): Promise<StoredFile[]> {
  const folder = localPath(prefix)
  let names: string[]
  try {
    names = await fs.readdir(folder)
  } catch (error) {
    if (isNotFound(error)) return []
    throw error
  }
  const files: StoredFile[] = []
  for (const name of names) {
    if (name.endsWith('.meta')) continue
    const stat = await fs.stat(path.join(folder, name))
    if (stat.isFile()) files.push({ key: `${prefix}${name}`, modifiedAt: stat.mtime })
  }
  return files
}

// --- Public API (delegates to active driver) ---

export interface StoredFile {
  key: string
  modifiedAt: Date
}

/** The files of one of a congregation's folders (the `feature` of `buildStorageKey`), in no particular order. */
export function listFiles(congregationId: number, feature: string): Promise<StoredFile[]> {
  const prefix = buildStorageKey(congregationId, feature, '')
  return useS3 ? s3List(prefix) : localList(prefix)
}

export function uploadFile(key: string, body: ArrayBuffer | Buffer | Uint8Array, contentType: string): Promise<void> {
  return useS3 ? s3Upload(key, body, contentType) : localUpload(key, body, contentType)
}

/** Thrown when a streamed upload passes the cap it was given. Nothing is left stored under its key. */
export class UploadTooLargeError extends Error {
  readonly code = 'UPLOAD_TOO_LARGE'
  readonly maxBytes: number

  constructor(maxBytes: number) {
    super(`Upload exceeds the ${maxBytes}-byte limit`)
    this.name = 'UploadTooLargeError'
    this.maxBytes = maxBytes
  }
}

/**
 * Stores a stream as it arrives, without holding it whole in memory. Its bytes are counted while they pass: a stream
 * over `maxBytes` is cut off and the upload is refused with an UploadTooLargeError. Any failure (the cap, a broken
 * source, a storage error) deletes what was written under `key`, so a refused upload leaves nothing behind. `key` must
 * be a fresh key: an existing object there would be deleted by the cleanup. Resolves with the number of bytes stored.
 */
export async function uploadFileStream(
  key: string,
  source: Readable,
  contentType: string,
  maxBytes: number,
): Promise<number> {
  let stored = 0
  let overCap = false
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      stored += chunk.length
      if (stored <= maxBytes) callback(null, chunk)
      else {
        overCap = true
        callback(new UploadTooLargeError(maxBytes))
      }
    },
  })
  // A failure of the source destroys the counter, so it reaches the store through the counter.
  pipeline(source, counter).catch(() => undefined)
  try {
    if (useS3) await s3UploadStream(key, counter, contentType)
    else await localUploadStream(key, counter, contentType)
    return stored
  } catch (error) {
    await deleteFileFromStorage(key)
    // Decided by the counter, not by which error surfaced: a cleanup that fails after the cap was passed still refuses it.
    if (overCap) throw new UploadTooLargeError(maxBytes)
    throw error
  }
}

export function getFile(key: string): Promise<{ body: ReadableStream; contentType: string } | null> {
  return useS3 ? s3GetFile(key) : localGetFile(key)
}

export function getFileBuffer(key: string): Promise<Buffer | null> {
  return useS3 ? s3GetFileBuffer(key) : localGetFileBuffer(key)
}

export function deleteFileFromStorage(key: string): Promise<void> {
  return useS3 ? s3Delete(key) : localDelete(key)
}

export function buildStorageKey(congregationId: number, feature: string, filename: string): string {
  return `${congregationId}/${feature}/${filename}`
}
