import { randomBytes } from 'node:crypto'
import JsZip, { type JSZipObject } from 'jszip'
import { describe, expect, it } from 'vitest'
import { declareEntryCount, declareUncompressedSize } from '~/tests/helpers/zip-archive'
import {
  ARCHIVE_LIMITS,
  assertArchiveWithinLimits,
  fallbackServiceOrders,
  isArchiveRefusal,
  loadArchive,
  readArchiveFile,
  readManifest,
  readNdjsonFile,
  writeNdjsonFile,
} from './ndjson-archive'

const MISSING_MANIFEST_PATTERN = /missing manifest\.json/
const RATIO_PATTERN = /compression ratio/
const SIZE_PATTERN = /size/
const ENTRIES_PATTERN = /entries/
const UNREADABLE_SIZES_PATTERN = /unreadable entry sizes/
const ZIP64_PATTERN = /zip64/
const BAD_SIZE_PATTERN = /Invalid archive: .*declared size/

describe('readManifest', () => {
  it('parses manifest.json from the archive', async () => {
    const zip = new JsZip()
    zip.file('manifest.json', JSON.stringify({ version: '2.0', entityCounts: { users: 3 } }))
    const manifest = await readManifest(zip)
    expect(manifest.version).toBe('2.0')
    expect(manifest.entityCounts).toEqual({ users: 3 })
  })

  it('throws when manifest.json is missing', async () => {
    const zip = new JsZip()
    await expect(readManifest(zip)).rejects.toThrow(MISSING_MANIFEST_PATTERN)
  })
})

describe('readNdjsonFile', () => {
  it('returns [] when the file is absent', async () => {
    const zip = new JsZip()
    expect(await readNdjsonFile(zip, 'members')).toEqual([])
  })

  it('parses one record per non-empty line', async () => {
    const zip = new JsZip()
    zip.file('data/members.ndjson', '{"id":1}\n{"id":2}\n\n{"id":3}\n')
    expect(await readNdjsonFile<{ id: number }>(zip, 'members')).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])
  })
})

describe('writeNdjsonFile', () => {
  it('writes an empty file for an empty record list', async () => {
    const zip = new JsZip()
    writeNdjsonFile(zip, 'members', [])
    const content = await zip.file('data/members.ndjson')?.async('string')
    expect(content).toBe('')
  })

  it('writes one JSON object per line with a trailing newline', async () => {
    const zip = new JsZip()
    writeNdjsonFile(zip, 'members', [{ id: 1 }, { id: 2 }])
    const content = await zip.file('data/members.ndjson')?.async('string')
    expect(content).toBe('{"id":1}\n{"id":2}\n')
  })
})

describe('fallbackServiceOrders', () => {
  it('numbers each parent’s services by id, from 0 in steps of 5, whatever the file’s order', () => {
    const records = [
      { id: 7, eventId: 2 },
      { id: 3, eventId: 1 },
      { id: 5, eventId: 2 },
      { id: 1, eventId: 1 },
      { id: 9, eventId: 1 },
    ]

    const orders = fallbackServiceOrders(records, record => record.eventId)

    expect(Object.fromEntries(orders)).toEqual({ 1: 0, 3: 5, 9: 10, 5: 0, 7: 5 })
  })
})

describe('assertArchiveWithinLimits', () => {
  it('accepts an ordinary archive', async () => {
    const zip = new JsZip()
    zip.file('manifest.json', JSON.stringify({ version: '2.0', entityCounts: {} }))
    zip.file('data/territories.ndjson', '{"number":"1"}\n'.repeat(1000))
    const reloaded = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

    expect(() => assertArchiveWithinLimits(reloaded)).not.toThrow()
  })

  it('refuses a zip bomb: a small file that inflates far beyond any real ratio', async () => {
    const zip = new JsZip()
    // 1 MB is the smallest entry the ratio check applies to (ratioCheckMinBytes), and zeros deflate far past 100:1.
    zip.file('data/territories.ndjson', Buffer.alloc(1024 * 1024, 0), { compression: 'DEFLATE' })
    const bomb = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

    expect(() => assertArchiveWithinLimits(bomb)).toThrow(RATIO_PATTERN)
  })

  it('refuses an archive whose entries inflate beyond the total size cap, read from the central directory', async () => {
    const zip = new JsZip()
    zip.file('data/a.ndjson', 'x')
    const reloaded = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
    // Claimed sizes, as a crafted central directory could state them: nothing is inflated to find out.
    for (const file of Object.values(reloaded.files)) {
      const data = (file as unknown as { _data: { uncompressedSize: number } })._data
      data.uncompressedSize = 3 * 1024 * 1024 * 1024
    }

    expect(() => assertArchiveWithinLimits(reloaded)).toThrow(SIZE_PATTERN)
  })

  it('refuses an archive with too many entries', async () => {
    const zip = new JsZip()
    for (let i = 0; i < 50_001; i++) zip.file(`files/${i}.bin`, '')
    const many = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

    expect(() => assertArchiveWithinLimits(many)).toThrow(ENTRIES_PATTERN)
  }, 60_000)
})

describe('reading an archive entry against its declared size', () => {
  const ZEROS = 64 * 1024

  it('refuses an entry that inflates past the size its headers declare, and stops there', async () => {
    const zip = new JsZip()
    zip.file('files/board/bomb.pdf', Buffer.alloc(ZEROS, 0), { compression: 'DEFLATE' })
    const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    // The headers now claim 1000 bytes; the data inflates to 4 MB.
    const understated = await loadArchive(declareUncompressedSize(archive, 1000))

    await expect(readArchiveFile(understated.file('files/board/bomb.pdf') as JSZipObject)).rejects.toThrow(
      BAD_SIZE_PATTERN,
    )
  })

  it('refuses an archive whose headers understate an entry before anything reads it', async () => {
    const zip = new JsZip()
    zip.file('manifest.json', JSON.stringify({ version: '2.0', entityCounts: {} }) + ' '.repeat(ZEROS))
    const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const understated = await loadArchive(declareUncompressedSize(archive, 100))

    await expect(readManifest(understated)).rejects.toThrow(BAD_SIZE_PATTERN)
  })

  it('reads an ordinary entry in full through the capped reader', async () => {
    const zip = new JsZip()
    zip.file('data/territories.ndjson', '{"number":"1"}\n{"number":"2"}\n')
    const archive = await loadArchive(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

    expect(await readNdjsonFile<{ number: string }>(archive, 'territories')).toEqual([{ number: '1' }, { number: '2' }])
  })

  it('accepts an empty file, as an export writes for each kind of data the congregation has none of', async () => {
    const zip = new JsZip()
    zip.file('data/campaigns.ndjson', '')
    const archive = await loadArchive(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

    expect(await readNdjsonFile(archive, 'campaigns')).toEqual([])
  })

  it('reads nothing of an entry that declares itself empty and is not', async () => {
    const zip = new JsZip()
    zip.file('files/board/bomb.pdf', Buffer.alloc(ZEROS, 0), { compression: 'DEFLATE' })
    const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const understated = await loadArchive(declareUncompressedSize(archive, 0))

    expect(await readArchiveFile(understated.file('files/board/bomb.pdf') as JSZipObject)).toHaveLength(0)
  })

  it('fails closed when an entry’s sizes are not finite numbers', async () => {
    const zip = new JsZip()
    zip.file('data/a.ndjson', 'x')
    const reloaded = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
    const data = (reloaded.file('data/a.ndjson') as unknown as { _data: { uncompressedSize: number } })._data
    data.uncompressedSize = Number.NaN

    expect(() => assertArchiveWithinLimits(reloaded)).toThrow(UNREADABLE_SIZES_PATTERN)
    await expect(readArchiveFile(reloaded.file('data/a.ndjson') as JSZipObject)).rejects.toThrow(
      UNREADABLE_SIZES_PATTERN,
    )
  })

  it('refuses a running total over the cap, though each entry is under it', async () => {
    // Random bytes do not compress, so only the running total is over the line here, not the ratio.
    const zip = new JsZip()
    zip.file('files/board/a.pdf', randomBytes(64 * 1024), { compression: 'DEFLATE' })
    zip.file('files/board/b.pdf', randomBytes(64 * 1024), { compression: 'DEFLATE' })
    const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const limits = { ...ARCHIVE_LIMITS, maxUncompressedBytes: 96 * 1024 }

    await expect(loadArchive(archive, limits)).rejects.toThrow(SIZE_PATTERN)
    const single = new JsZip()
    single.file('files/board/a.pdf', randomBytes(64 * 1024), { compression: 'DEFLATE' })
    await expect(loadArchive(await single.generateAsync({ type: 'nodebuffer' }), limits)).resolves.toBeDefined()
  })

  it('draws the ratio line exactly: a ratio at the cap passes, one step over is refused', async () => {
    const zip = new JsZip()
    zip.file('data/territories.ndjson', 'x'.repeat(64 * 1024), { compression: 'DEFLATE' })
    const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const compressed = (await JsZip.loadAsync(archive)).file('data/territories.ndjson') as unknown as {
      _data: { compressedSize: number }
    }
    const limits = { ...ARCHIVE_LIMITS, maxCompressionRatio: 10, ratioCheckMinBytes: 1 }
    const atCap = await JsZip.loadAsync(declareUncompressedSize(archive, compressed._data.compressedSize * 10))
    const overCap = await JsZip.loadAsync(declareUncompressedSize(archive, compressed._data.compressedSize * 10 + 1))

    expect(() => assertArchiveWithinLimits(atCap, limits)).not.toThrow()
    expect(() => assertArchiveWithinLimits(overCap, limits)).toThrow(RATIO_PATTERN)
  })
})

describe('loadArchive', () => {
  it('refuses a file that is not a zip, as a refusal of the archive', async () => {
    const refusal = await loadArchive(Buffer.from('definitely not a zip file')).catch(error => error)
    expect(isArchiveRefusal(refusal.message)).toBe(true)
  })

  it('refuses an archive whose end record states too few entries: the records are counted, not the count', async () => {
    const zip = new JsZip()
    for (let i = 0; i < 40; i++) zip.file(`files/${i}.bin`, '')
    const archive = declareEntryCount(await zip.generateAsync({ type: 'nodebuffer' }), 1)

    await expect(loadArchive(archive, { ...ARCHIVE_LIMITS, maxEntries: 10 })).rejects.toThrow(ENTRIES_PATTERN)
  })

  it('refuses a zip64 archive outright', async () => {
    const zip = new JsZip()
    zip.file('data/a.ndjson', 'x')
    const archive = declareEntryCount(await zip.generateAsync({ type: 'nodebuffer' }), 0xffff)

    await expect(loadArchive(archive)).rejects.toThrow(ZIP64_PATTERN)
  })
})

describe('readManifest on a broken manifest', () => {
  it('refuses a manifest that is not JSON, as a refusal of the archive', async () => {
    const zip = new JsZip()
    zip.file('manifest.json', '{not json')
    const refusal = await readManifest(zip).catch(error => error)
    expect(isArchiveRefusal(refusal.message)).toBe(true)
  })
})
