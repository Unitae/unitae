import JsZip from 'jszip'
import type { ManifestJson } from './data-transfer.type'

// Limits on a .unitae archive, refused before anything is inflated. An archive's own claims (its entry count and
// the sizes its headers declare) are read first to refuse early, then every entry is read through readArchiveFile,
// which stops at the size its headers declare: so a lie in the headers cannot make Unitae inflate more than it
// claims. NDJSON deflates roughly ten to twenty-five times, so the ratio cap sits well above any real archive.
export interface ArchiveLimits {
  /** Entries in the archive, directories included, counted from its records. */
  maxEntries: number
  /** The uncompressed size of all entries together, as declared. */
  maxUncompressedBytes: number
  /** Declared uncompressed size over compressed size, for an entry of at least `ratioCheckMinBytes`. */
  maxCompressionRatio: number
  ratioCheckMinBytes: number
}

export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 50_000,
  maxUncompressedBytes: 2 * 1024 * 1024 * 1024,
  maxCompressionRatio: 100,
  ratioCheckMinBytes: 1024 * 1024,
}

/**
 * A refusal of the archive itself: it is not one Unitae reads, or is over its limits. The worker keeps only the
 * message of a failed job, so the prefix is the marker the page reads to tell it from a check that broke.
 */
export const ARCHIVE_REFUSAL_PREFIX = 'Invalid archive:'

export class ArchiveRefusedError extends Error {
  constructor(reason: string) {
    super(`${ARCHIVE_REFUSAL_PREFIX} ${reason}`)
    this.name = 'ArchiveRefusedError'
  }
}

export function isArchiveRefusal(failedReason: string | null | undefined): boolean {
  return failedReason?.startsWith(ARCHIVE_REFUSAL_PREFIX) === true
}

const CENTRAL_HEADER = 0x02014b50
const END_OF_CENTRAL_DIRECTORY = 0x06054b50
const CENTRAL_HEADER_LENGTH = 46
const END_RECORD_LENGTH = 22
const MAX_ZIP_COMMENT = 0xffff
const ZIP64_MARKER_16 = 0xffff
const ZIP64_MARKER_32 = 0xffffffff

/**
 * Refuses an archive whose central directory holds more records than allowed, before JSZip builds an object for each.
 * The records are walked by their own signatures, the way JSZip reads them: the count the end record states may lie.
 * Zip64 archives are refused, since Unitae's own archives never need them. So is a record that states no size but has a
 * checksum: JSZip would read it as empty, and its rows would go missing without a word.
 */
export function assertEntryCountWithinLimits(archive: Buffer, maxEntries: number): void {
  const earliest = Math.max(0, archive.length - END_RECORD_LENGTH - MAX_ZIP_COMMENT)
  let end = -1
  for (let at = archive.length - END_RECORD_LENGTH; at >= earliest; at--) {
    if (archive.readUInt32LE(at) === END_OF_CENTRAL_DIRECTORY) {
      end = at
      break
    }
  }
  if (end < 0) return

  const entriesOnDisk = archive.readUInt16LE(end + 10)
  const centralOffset = archive.readUInt32LE(end + 16)
  if (entriesOnDisk === ZIP64_MARKER_16 || centralOffset === ZIP64_MARKER_32) {
    throw new ArchiveRefusedError('zip64 archives are not read')
  }

  let at = centralOffset
  let records = 0
  while (at + CENTRAL_HEADER_LENGTH <= archive.length && archive.readUInt32LE(at) === CENTRAL_HEADER) {
    records++
    if (records > maxEntries) throw new ArchiveRefusedError(`too many entries (more than ${maxEntries})`)
    if (archive.readUInt32LE(at + 24) === 0 && archive.readUInt32LE(at + 16) !== 0) {
      throw new ArchiveRefusedError('an entry that is not empty declares itself empty')
    }
    at +=
      CENTRAL_HEADER_LENGTH +
      archive.readUInt16LE(at + 28) +
      archive.readUInt16LE(at + 30) +
      archive.readUInt16LE(at + 32)
  }
}

/**
 * Opens an uploaded archive, refusing it first if it is over its limits. Every failure to read it as a zip is a
 * refusal of the archive, as is a size claim over a limit; nothing inside an entry is inflated here.
 */
export async function loadArchive(archive: Buffer, limits: ArchiveLimits = ARCHIVE_LIMITS): Promise<JsZip> {
  assertEntryCountWithinLimits(archive, limits.maxEntries)
  let zip: JsZip
  try {
    zip = await JsZip.loadAsync(archive)
  } catch {
    throw new ArchiveRefusedError('not a readable zip file')
  }
  assertArchiveWithinLimits(zip, limits)
  return zip
}

interface CentralDirectoryEntry {
  uncompressedSize: number
  compressedSize: number
}

/**
 * Refuses an archive that would inflate past the entry, size or ratio limits. Throws; reads no entry content.
 * These are the archive's own claims, from its central directory: readArchiveFile holds it to them while reading.
 */
export function assertArchiveWithinLimits(zip: JsZip, limits: ArchiveLimits = ARCHIVE_LIMITS): void {
  const entries = Object.values(zip.files).filter(file => !file.dir)
  if (entries.length > limits.maxEntries) {
    throw new ArchiveRefusedError(`too many entries (${entries.length})`)
  }

  let total = 0
  for (const file of entries) {
    const declared = declaredSizesOf(file)
    // A declared empty entry: an export writes one for each kind of data the congregation has none of.
    if (!declared) continue
    const { uncompressedSize, compressedSize } = declared
    total += uncompressedSize
    if (total > limits.maxUncompressedBytes) {
      throw new ArchiveRefusedError('uncompressed size above the limit')
    }
    if (
      uncompressedSize >= limits.ratioCheckMinBytes &&
      uncompressedSize > compressedSize * limits.maxCompressionRatio
    ) {
      throw new ArchiveRefusedError(`compression ratio above the limit (${file.name})`)
    }
  }
}

/**
 * The sizes an entry's central directory declares, or null for one without any: built in memory, or declared empty,
 * which JsZip loads as an empty text. Any other loaded entry declares both, so a half-declared or non-numeric one is refused by the caller.
 */
function declaredSizesOf(file: JsZip.JSZipObject): CentralDirectoryEntry | null {
  const data = (file as unknown as { _data?: Partial<CentralDirectoryEntry> })._data
  if (data?.uncompressedSize === undefined && data?.compressedSize === undefined) return null
  const { uncompressedSize, compressedSize } = data
  if (!Number.isFinite(uncompressedSize) || !Number.isFinite(compressedSize)) {
    throw new ArchiveRefusedError('unreadable entry sizes')
  }
  return { uncompressedSize: uncompressedSize as number, compressedSize: compressedSize as number }
}

interface InflatingStream {
  on(event: 'data', listener: (chunk: Uint8Array) => void): this
  on(event: 'end', listener: () => void): this
  on(event: 'error', listener: (error: Error) => void): this
  pause(): void
  resume(): void
}

/**
 * Reads one entry's content. An entry of a loaded archive is inflated through its stream and cut off as soon as it
 * passes the uncompressed size its headers declare, so a header that understates the entry costs no more than that
 * size. An entry built in memory is read whole, since its content is already ours.
 */
export function readArchiveFile(file: JsZip.JSZipObject): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    // Inside the executor, so unreadable sizes reject the promise rather than throw past the caller.
    const declared = declaredSizesOf(file)
    if (!declared) {
      resolve(file.async('uint8array'))
      return
    }
    const limit = declared.uncompressedSize
    const chunks: Uint8Array[] = []
    let read = 0
    let refused = false
    const stream = (file as unknown as { internalStream(type: 'uint8array'): InflatingStream }).internalStream(
      'uint8array',
    )
    stream.on('data', chunk => {
      if (refused) return
      read += chunk.length
      if (read > limit) {
        refused = true
        stream.pause()
        reject(new ArchiveRefusedError(`${file.name} inflates past its declared size`))
        return
      }
      chunks.push(chunk)
    })
    stream.on('end', () => {
      if (!refused) resolve(concatenate(chunks, read))
    })
    stream.on('error', error => reject(error))
    stream.resume()
  })
}

function concatenate(chunks: Uint8Array[], length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

const decoder = new TextDecoder('utf-8')

export async function readManifest(zip: JsZip): Promise<ManifestJson> {
  const manifestFile = zip.file('manifest.json')
  if (!manifestFile) {
    throw new ArchiveRefusedError('missing manifest.json')
  }
  return parseJson<ManifestJson>(decoder.decode(await readArchiveFile(manifestFile)), 'manifest.json')
}

export async function readNdjsonFile<T>(zip: JsZip, name: string): Promise<T[]> {
  const file = zip.file(`data/${name}.ndjson`)
  if (!file) return []
  const content = decoder.decode(await readArchiveFile(file))
  return content
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => parseJson<T>(line, `data/${name}.ndjson`))
}

function parseJson<T>(text: string, where: string): T {
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ArchiveRefusedError(`${where} is not valid JSON`)
  }
}

/** Whether the archive holds the file at all: since it writes every one, even empty, its absence names an older archive. */
export function hasNdjsonFile(zip: JsZip, name: string): boolean {
  return zip.file(`data/${name}.ndjson`) != null
}

export function writeNdjsonFile(zip: JsZip, name: string, records: object[]): void {
  if (records.length === 0) {
    zip.file(`data/${name}.ndjson`, '')
    return
  }
  const content = `${records.map(r => JSON.stringify(r)).join('\n')}\n`
  zip.file(`data/${name}.ndjson`, content)
}

/**
 * The order of services from an archive written before they had one (pre-2.17): by their id in the archive — the order
 * they were created in, the migration's rule — each parent counting from 0 in steps of 5. The file's own row order says
 * nothing: the export had no ORDER BY, and an updated row moves in the table.
 */
export function fallbackServiceOrders<R extends { id: number }>(
  records: R[],
  parentOf: (record: R) => number,
): Map<number, number> {
  const orders = new Map<number, number>()
  const next = new Map<number, number>()
  for (const record of [...records].sort((a, b) => a.id - b.id)) {
    const parent = parentOf(record)
    const position = next.get(parent) ?? 0
    next.set(parent, position + 1)
    orders.set(record.id, position * 5)
  }
  return orders
}
