import { createHash } from 'node:crypto'
import { type FileHandle, open } from 'node:fs/promises'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import {
  Compression,
  EtagMismatch,
  FetchSource,
  PMTiles,
  type RangeResponse,
  SharedPromiseCache,
  type Source,
} from 'pmtiles'
import { getS3Client } from '~/shared/infra/file-storage.server'
import logger from '~/shared/infra/logger.server'
import { getOptionalEnv } from '~/shared/utils/env.server'

// The map's base tiles: one PMTiles archive (Protomaps), named by `UNITAE_MAP_TILES`: a path on the server, an
// `s3://bucket/key` read with the instance's storage credentials (a private bucket), or a public http(s) URL. The app
// serves its tiles itself — the browser never reaches the archive — and keeps the recent ones in memory. Without the
// variable there is no map, on screen nor of a zone on its card.

export interface MapTile {
  /** The vector tile, gzipped. */
  data: Uint8Array<ArrayBuffer>
  /** The `Content-Encoding` to send it with. */
  encoding: 'gzip'
}

interface ArchiveHeader {
  tileCompression: number
  rootDirectoryOffset: number
  rootDirectoryLength: number
  tileDataLength?: number
  numTileEntries: number
  numAddressedTiles: number
  maxZoom: number
  etag?: string
}

/** The part of the pmtiles reader the store uses. */
export interface TileArchive {
  getHeader(): Promise<ArchiveHeader>
  getZxy(z: number, x: number, y: number): Promise<{ data: ArrayBuffer } | undefined>
}

export interface TileStore {
  /** Changes when the archive is replaced: tile addresses carry it, so browsers may keep a tile for good. */
  edition(): Promise<string>
  /** The deepest zoom the archive holds; maps enlarge its tiles past it. */
  maxZoom(): Promise<number>
  tile(z: number, x: number, y: number): Promise<MapTile | null>
}

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024
/** What an entry costs beyond its bytes (key, map node, object): an empty tile is not free. */
const ENTRY_COST = 256
const REMOTE = /^https?:\/\//
const S3_LOCATION = /^s3:\/\/([^/]+)\/(.+)$/

const gzipped = promisify(gzip)

/** The archive reader decompresses gzip itself (and nothing else): other archives are refused. */
function assertReadable(compression: number) {
  if (compression === Compression.Gzip || compression === Compression.None || compression === Compression.Unknown)
    return
  throw new Error(`Map tiles: the archive's tile compression (${compression}) is not supported`)
}

/** A short name for the archive's contents, from the header fields that change with them. */
function editionOf(header: ArchiveHeader): string {
  const fields = [
    header.rootDirectoryOffset,
    header.rootDirectoryLength,
    header.tileDataLength ?? 0,
    header.numTileEntries,
    header.numAddressedTiles,
    header.maxZoom,
    header.etag ?? '',
  ]
  return createHash('sha256').update(fields.join('|')).digest('hex').slice(0, 10)
}

/** Tiles from an archive, the most recently used kept in memory up to `maxBytes`, a tile read once at a time. */
export function createTileStore(archive: TileArchive, { maxBytes = DEFAULT_MAX_BYTES } = {}): TileStore {
  let header: Promise<ArchiveHeader> | null = null
  const readHeader = () => {
    header ??= archive.getHeader().catch(error => {
      header = null
      throw error
    })
    return header
  }
  const cache = new Map<string, MapTile | null>()
  const reading = new Map<string, Promise<MapTile | null>>()
  let bytes = 0

  const weight = (tile: MapTile | null) => ENTRY_COST + (tile?.data.byteLength ?? 0)
  const remember = (key: string, tile: MapTile | null) => {
    cache.set(key, tile)
    bytes += weight(tile)
    for (const [oldest, old] of cache) {
      if (bytes <= maxBytes) break
      cache.delete(oldest)
      bytes -= weight(old)
    }
  }

  return {
    edition: async () => editionOf(await readHeader()),
    maxZoom: async () => (await readHeader()).maxZoom,
    tile(z, x, y) {
      const key = `${z}/${x}/${y}`
      if (cache.has(key)) {
        const tile = cache.get(key) ?? null
        // Most recently used goes to the end of the line.
        cache.delete(key)
        cache.set(key, tile)
        return Promise.resolve(tile)
      }
      const pending = reading.get(key)
      if (pending != null) return pending
      const read = (async () => {
        assertReadable((await readHeader()).tileCompression)
        // The reader hands the tile decompressed: gzip it once here, so memory and the network carry it small.
        const found = await archive.getZxy(z, x, y)
        const tile: MapTile | null =
          found == null ? null : { data: new Uint8Array(await gzipped(new Uint8Array(found.data))), encoding: 'gzip' }
        remember(key, tile)
        return tile
      })().finally(() => reading.delete(key))
      reading.set(key, read)
      return read
    },
  }
}

/** Reads an archive kept on the server's disk, through one file handle. */
export class FileArchiveSource implements Source {
  private handle: Promise<FileHandle> | null = null

  constructor(private readonly path: string) {}

  getKey() {
    return this.path
  }

  /** The server keeps its archive open for its whole life; this is for whoever opens one briefly. */
  async close() {
    const handle = this.handle
    this.handle = null
    await (await handle)?.close()
  }

  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    this.handle ??= open(this.path, 'r').catch(error => {
      // The next read tries again.
      this.handle = null
      throw error
    })
    const handle = await this.handle
    const buffer = Buffer.alloc(length)
    // A read may return less than asked: keep reading until the range is whole or the file ends.
    let filled = 0
    while (filled < length) {
      const { bytesRead } = await handle.read(buffer, filled, length - filled, offset + filled)
      if (bytesRead === 0) break
      filled += bytesRead
    }
    return { data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + filled) }
  }
}

/** The part of an S3 client the archive needs: ranged GETs. */
interface RangeClient {
  send(
    command: { input: unknown },
    options?: { abortSignal?: AbortSignal },
  ): Promise<{
    Body?: { transformToByteArray(): Promise<Uint8Array> }
    ETag?: string
  }>
}

/** Reads an archive kept in a private bucket, by ranges, with the instance's storage credentials. */
export class S3ArchiveSource implements Source {
  private client: Promise<RangeClient> | null = null

  constructor(
    private readonly bucket: string,
    private readonly key: string,
    private readonly createClient: () => Promise<RangeClient> = getS3Client as () => Promise<RangeClient>,
  ) {}

  getKey() {
    return `s3://${this.bucket}/${this.key}`
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    const { GetObjectCommand } = await import('@aws-sdk/client-s3')
    this.client ??= this.createClient()
    const range = `bytes=${offset}-${offset + length - 1}`
    try {
      const response = await (await this.client).send(
        new GetObjectCommand({ Bucket: this.bucket, Key: this.key, Range: range, ...(etag ? { IfMatch: etag } : {}) }),
        { abortSignal: signal },
      )
      const bytes = (await response.Body?.transformToByteArray()) ?? new Uint8Array()
      return {
        data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
        etag: response.ETag,
      }
    } catch (error) {
      // The object changed under the reader: it re-reads the header and the directories.
      if (error instanceof Error && error.name === 'PreconditionFailed') throw new EtagMismatch()
      throw error
    }
  }
}

/**
 * The limit on the archive's index entries in memory. The reader drops one as soon as it reaches the limit, so eleven
 * stay: the header, the root and nine sections. A section of a worldwide archive is some 60,000 objects, about 5 MB of
 * heap; the reader's default of 100 is more than the whole heap of a server with 512 MB. A section covers a wide area
 * at one zoom: one congregation's maps read six to eight of them. One that has gone costs one more ranged read.
 */
export const MAX_INDEX_ENTRIES = 12

/**
 * The reader's index cache, without the failed reads. The reader keeps them: one failed read of the header would
 * answer every later one, so the map would stay down until a restart, and failed sections would stay past the limit.
 */
class ArchiveIndexCache extends SharedPromiseCache {
  constructor() {
    super(MAX_INDEX_ENTRIES)
  }

  override async getHeader(source: Source) {
    try {
      return await super.getHeader(source)
    } catch (error) {
      this.cache.delete(source.getKey())
      throw error
    }
  }

  override async getDirectory(...args: Parameters<SharedPromiseCache['getDirectory']>) {
    try {
      return await super.getDirectory(...args)
    } catch (error) {
      const [source, offset, length, header] = args
      this.cache.delete(`${source.getKey()}|${header.etag || ''}|${offset}|${length}`)
      throw error
    }
  }

  /** The archive changed: its header is read again by whoever asks next, who also gets the error if that fails. */
  override invalidate(source: Source) {
    this.cache.delete(source.getKey())
    return Promise.resolve()
  }
}

/** Longer than any read of a few kilobytes takes. */
export const READ_LIMIT_MS = 8000

/**
 * A source whose reads all end. Readers share a read under way, so one the storage never answers would hold every
 * later map too: past the limit it is cancelled, its connection closed, and the next reader asks again.
 */
export class EndingSource implements Source {
  constructor(readonly inner: Source) {}

  getKey() {
    return this.inner.getKey()
  }

  async getBytes(offset: number, length: number, _signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    const reading = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const tooLate = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Map tiles: the archive did not answer in time')), READ_LIMIT_MS)
    })
    try {
      return await Promise.race([this.inner.getBytes(offset, length, reading.signal, etag), tooLate])
    } catch (error) {
      reading.abort()
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}

/** Exported for the tests. */
export function openArchive(location: string): TileArchive {
  const s3 = S3_LOCATION.exec(location)
  const source =
    s3 != null
      ? new S3ArchiveSource(s3[1], s3[2])
      : REMOTE.test(location)
        ? new FetchSource(location)
        : new FileArchiveSource(location)
  return new PMTiles(new EndingSource(source), new ArchiveIndexCache())
}

let opened: { location: string; store: TileStore } | null = null

/** The instance's map tiles, or null when it names no archive (no map then, on screen nor of a zone on its card). */
export function getMapTiles(): TileStore | null {
  const location = getOptionalEnv('UNITAE_MAP_TILES')?.trim()
  if (location == null || location === '') return null
  if (opened?.location !== location) {
    logger.info('Map tiles: reading the archive', {
      tag: 'map-tiles',
      from: S3_LOCATION.test(location) ? 'bucket' : REMOTE.test(location) ? 'url' : 'file',
    })
    opened = { location, store: createTileStore(openArchive(location)) }
  }
  return opened.store
}
