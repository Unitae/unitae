import type JsZip from 'jszip'
import type { ManifestJson } from './data-transfer.type'

// Limits checked from the zip's central directory, before anything is inflated: a crafted archive can claim
// any sizes, so they are read only to refuse, never trusted to allocate. A real archive holds a few dozen
// NDJSON files and its board PDFs, and compresses by a few times at most.
export const MAX_ARCHIVE_ENTRIES = 50_000
export const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024
export const MAX_COMPRESSION_RATIO = 100
const RATIO_CHECK_MIN_BYTES = 1024 * 1024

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

interface CentralDirectoryEntry {
  uncompressedSize: number
  compressedSize: number
}

/** Refuses an archive that would inflate past the entry, size or ratio caps. Throws; reads no entry content. */
export function assertArchiveWithinLimits(zip: JsZip): void {
  const entries = Object.values(zip.files).filter(file => !file.dir)
  if (entries.length > MAX_ARCHIVE_ENTRIES) {
    throw new Error(`Invalid archive: too many entries (${entries.length})`)
  }

  let total = 0
  for (const file of entries) {
    const { uncompressedSize, compressedSize } = (file as unknown as { _data: CentralDirectoryEntry })._data
    total += uncompressedSize
    if (total > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      throw new Error('Invalid archive: uncompressed size above the limit')
    }
    if (uncompressedSize >= RATIO_CHECK_MIN_BYTES && uncompressedSize > compressedSize * MAX_COMPRESSION_RATIO) {
      throw new Error(`Invalid archive: compression ratio above the limit (${file.name})`)
    }
  }
}

export async function readManifest(zip: JsZip): Promise<ManifestJson> {
  const manifestFile = zip.file('manifest.json')
  if (!manifestFile) {
    throw new Error('Invalid archive: missing manifest.json')
  }
  return JSON.parse(await manifestFile.async('string')) as ManifestJson
}

export async function readNdjsonFile<T>(zip: JsZip, name: string): Promise<T[]> {
  const file = zip.file(`data/${name}.ndjson`)
  if (!file) return []
  const content = await file.async('string')
  return content
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => JSON.parse(line) as T)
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
