import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { EtagMismatch, FetchSource, tileIdToZxy } from 'pmtiles'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The map's tiles, read from one PMTiles archive (a file or a URL) and kept in memory. A fake archive stands in for
// the pmtiles reader: each read of a tile returns fresh bytes, so a cached answer shows up as the first bytes.

const env: Record<string, string | undefined> = {}
vi.mock('~/shared/utils/env.server', () => ({ getOptionalEnv: (name: string) => env[name] }))
vi.mock('~/shared/infra/logger.server', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const {
  createTileStore,
  EndingSource,
  FileArchiveSource,
  getMapTiles,
  MAX_INDEX_ENTRIES,
  openArchive,
  READ_LIMIT_MS,
  S3ArchiveSource,
} = await import('./map-tiles.server')

const HEADER = {
  tileCompression: 2,
  rootDirectoryOffset: 127,
  rootDirectoryLength: 4000,
  tileDataLength: 1_000_000,
  numTileEntries: 500,
  numAddressedTiles: 520,
  maxZoom: 15,
}

function fakeArchive(header: Partial<typeof HEADER> = {}) {
  let reads = 0
  return {
    getHeader: async () => ({ ...HEADER, ...header }),
    getZxy: async (z: number, x: number, y: number) => {
      if (z > 15) return undefined
      reads++
      return { data: new TextEncoder().encode(`${z}/${x}/${y}#${reads}`).buffer }
    },
  }
}

const EDITION = /^[0-9a-f]{10}$/
const COMPRESSION = /compression/
// The store gzips what the archive reader hands it (the reader decompresses tiles itself).
const text = (tile: { data: Uint8Array } | null) => (tile == null ? null : gunzipSync(tile.data).toString())

beforeEach(() => {
  for (const key of Object.keys(env)) delete env[key]
})

describe('the tile store', () => {
  it('names the archive with an edition that changes when the archive does', async () => {
    const first = await createTileStore(fakeArchive()).edition()
    expect(first).toMatch(EDITION)
    expect(await createTileStore(fakeArchive()).edition()).toBe(first)
    expect(await createTileStore(fakeArchive({ tileDataLength: 2_000_000 })).edition()).not.toBe(first)
  })

  it('hands the tile over gzipped, whatever the archive held', async () => {
    const tile = await createTileStore(fakeArchive()).tile(14, 8302, 5636)
    expect(tile?.encoding).toBe('gzip')
    expect(text(tile)).toBe('14/8302/5636#1')
    const plain = await createTileStore(fakeArchive({ tileCompression: 1 })).tile(14, 8302, 5636)
    expect(plain?.encoding).toBe('gzip')
    expect(text(plain)).toBe('14/8302/5636#1')
  })

  it('has nothing for a tile the archive does not hold', async () => {
    expect(await createTileStore(fakeArchive()).tile(16, 1, 1)).toBeNull()
  })

  it('answers a tile it read already from memory', async () => {
    const store = createTileStore(fakeArchive())
    await store.tile(14, 1, 1)
    await store.tile(14, 2, 2)
    expect(text(await store.tile(14, 1, 1))).toBe('14/1/1#1')
  })

  it('reads a tile once when two people ask for it at the same moment', async () => {
    const store = createTileStore(fakeArchive())
    const [a, b] = await Promise.all([store.tile(14, 1, 1), store.tile(14, 1, 1)])
    expect(text(a)).toBe('14/1/1#1')
    expect(text(b)).toBe('14/1/1#1')
  })

  it('counts the tiles it knows to be empty, so they cannot fill memory unseen', async () => {
    const store = createTileStore(fakeArchive(), { maxBytes: 2000 })
    await store.tile(14, 1, 1)
    // Zoom 16 is past the fake archive: every answer is « nothing », and each one is remembered and counted.
    for (let x = 0; x < 50; x++) await store.tile(16, x, 0)
    // So the real tile read first had to make room: asking again reads it afresh.
    expect(text(await store.tile(14, 1, 1))).toBe('14/1/1#2')
  })

  it('lets the least recently used tiles go past its size', async () => {
    // Each fake tile weighs 28 bytes once gzipped, plus what the store counts per entry: room for two.
    const store = createTileStore(fakeArchive(), { maxBytes: 2 * (28 + 256) + 100 })
    await store.tile(14, 1, 1)
    await store.tile(14, 2, 2)
    await store.tile(14, 1, 1) // used again: 2/2 is now the oldest
    await store.tile(14, 3, 3)
    expect(text(await store.tile(14, 1, 1))).toBe('14/1/1#1')
    expect(text(await store.tile(14, 2, 2))).toBe('14/2/2#4')
  })

  it('refuses an archive whose tiles a browser cannot read as they are', async () => {
    await expect(createTileStore(fakeArchive({ tileCompression: 4 })).tile(14, 1, 1)).rejects.toThrow(COMPRESSION)
  })
})

describe('getMapTiles', () => {
  it('has no map while the instance names no archive', () => {
    expect(getMapTiles()).toBeNull()
  })

  it('opens the archive the instance names, once', () => {
    env.UNITAE_MAP_TILES = 'https://tiles.example.org/planet.pmtiles'
    const store = getMapTiles()
    expect(store).not.toBeNull()
    expect(getMapTiles()).toBe(store)
  })
})

describe('an archive on the server’s disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'map-tiles-'))
  const path = join(dir, 'area.pmtiles')
  // 300 KB of known bytes: byte i is i % 251, so any range can be checked.
  writeFileSync(
    path,
    Uint8Array.from({ length: 300_000 }, (_, index) => index % 251),
  )

  it('reads exactly the range asked for, however large', async () => {
    const source = new FileArchiveSource(path)
    const { data } = await source.getBytes(120_000, 150_000)
    await source.close()
    const bytes = new Uint8Array(data)
    expect(bytes.byteLength).toBe(150_000)
    expect(bytes[0]).toBe(120_000 % 251)
    expect(bytes[149_999]).toBe((120_000 + 149_999) % 251)
  })

  it('opens the file again after it could not', async () => {
    const late = join(dir, 'late.pmtiles')
    const source = new FileArchiveSource(late)
    await expect(source.getBytes(0, 1)).rejects.toThrow('ENOENT')
    writeFileSync(late, Uint8Array.of(7))

    expect(new Uint8Array((await source.getBytes(0, 1)).data)).toEqual(Uint8Array.of(7))
    await source.close()
  })

  it('stops at the end of the file', async () => {
    const source = new FileArchiveSource(path)
    const { data } = await source.getBytes(299_990, 100)
    await source.close()
    expect(data.byteLength).toBe(10)
  })
})

describe('an archive in a private bucket', () => {
  it('asks the bucket for exactly the range, with the app’s credentials', async () => {
    const sent: { Bucket?: string; Key?: string; Range?: string }[] = []
    const client = {
      send: async (command: { input: { Bucket?: string; Key?: string; Range?: string } }) => {
        sent.push(command.input)
        return { Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3, 4]) }, ETag: '"abc"' }
      },
    }
    const source = new S3ArchiveSource('unitae-maps', 'planet-20261111.pmtiles', async () => client)
    const response = await source.getBytes(1000, 4)
    expect(new Uint8Array(response.data)).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(response.etag).toBe('"abc"')
    expect(sent).toEqual([{ Bucket: 'unitae-maps', Key: 'planet-20261111.pmtiles', Range: 'bytes=1000-1003' }])
    expect(source.getKey()).toBe('s3://unitae-maps/planet-20261111.pmtiles')
  })

  it('is what an s3:// address opens', () => {
    env.UNITAE_MAP_TILES = 's3://unitae-maps/planet-20261111.pmtiles'
    expect(getMapTiles()).not.toBeNull()
  })
})

describe('a storage that stops answering', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('fails the maps waiting for it, and answers the next ones', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const path = join(mkdtempSync(join(tmpdir(), 'map-silent-')), 'one.pmtiles')
    writeFileSync(path, archiveOfSections(1))
    vi.spyOn(FileArchiveSource.prototype, 'getBytes').mockImplementationOnce(() => new Promise(() => {}))
    const store = createTileStore(openArchive(path))
    const waiting = [store.maxZoom(), store.maxZoom()].map(zoom => zoom.catch((error: Error) => error.message))
    await vi.advanceTimersByTimeAsync(READ_LIMIT_MS)
    expect(await Promise.all(waiting)).toEqual(Array(2).fill('Map tiles: the archive did not answer in time'))

    expect(await store.maxZoom()).toBe(4)
  })

  it.each([
    ['a web address', (url: string) => new FetchSource(`${url}/maps/area.pmtiles`)],
    [
      'a bucket',
      (url: string) =>
        new S3ArchiveSource('maps', 'area.pmtiles', async () => {
          const { S3Client } = await import('@aws-sdk/client-s3')
          const credentials = { accessKeyId: 'test', secretAccessKey: 'test' }
          return new S3Client({ endpoint: url, region: 'auto', forcePathStyle: true, credentials })
        }),
    ],
  ])('closes the connection it gives up, to %s', async (_, sourceAt) => {
    let closed = () => {}
    const closing = new Promise<void>(resolve => {
      closed = resolve
    })
    let asked = () => {}
    const asking = new Promise<void>(resolve => {
      asked = resolve
    })
    const server = createServer(request => {
      request.socket.on('close', () => closed())
      asked()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      const read = new EndingSource(sourceAt(url)).getBytes(0, 10).catch((error: Error) => error.message)
      await asking
      await vi.advanceTimersByTimeAsync(READ_LIMIT_MS)

      expect(await read).toBe('Map tiles: the archive did not answer in time')
      await closing
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})

/** A number as the index writes it: seven bits a byte, the low ones first. */
function varint(value: number): number[] {
  const bytes: number[] = []
  let rest = value
  while (rest > 127) {
    bytes.push((rest % 128) + 128)
    rest = Math.floor(rest / 128)
  }
  return [...bytes, rest]
}

/** One index section: tile ids, run lengths, lengths, then offsets (written plus one). */
function indexSection(entries: { id: number; run: number; length: number; offset: number }[]): number[] {
  return [
    ...varint(entries.length),
    ...entries.flatMap((entry, index) => varint(entry.id - (entries[index - 1]?.id ?? 0))),
    ...entries.flatMap(entry => varint(entry.run)),
    ...entries.flatMap(entry => varint(entry.length)),
    ...entries.flatMap(entry => varint(entry.offset + 1)),
  ]
}

/** An uncompressed archive of zoom 4, each tile alone in an index section of its own. */
function archiveOfSections(count: number): Uint8Array {
  const firstId = (4 ** 4 - 1) / 3
  const sections = Array.from({ length: count }, (_, i) =>
    indexSection([{ id: firstId + i, run: 1, length: 1, offset: i }]),
  )
  let at = 0
  const root = indexSection(
    sections.map((section, i) => {
      const entry = { id: firstId + i, run: 0, length: section.length, offset: at }
      at += section.length
      return entry
    }),
  )
  const header = new DataView(new ArrayBuffer(127))
  new Uint8Array(header.buffer).set(new TextEncoder().encode('PMTiles'))
  header.setUint8(7, 3)
  const leavesAt = 127 + root.length
  const fields = [127, root.length, 0, 0, leavesAt, at, leavesAt + at, count, count, count, count]
  for (const [i, value] of fields.entries()) header.setBigUint64(8 + i * 8, BigInt(value), true)
  // Clustered; index and tiles uncompressed; vector tiles; zoom 4 alone.
  for (const [i, value] of [1, 1, 1, 1, 4, 4].entries()) header.setUint8(96 + i, value)
  return Uint8Array.from([...new Uint8Array(header.buffer), ...root, ...sections.flat(), ...new Uint8Array(count)])
}

describe('the archive’s index', () => {
  const count = MAX_INDEX_ENTRIES * 2
  const path = join(mkdtempSync(join(tmpdir(), 'map-index-')), 'sections.pmtiles')
  writeFileSync(path, archiveOfSections(count))

  function openWithReads() {
    const reads = vi.spyOn(FileArchiveSource.prototype, 'getBytes')
    const archive = openArchive(path)
    const tile = (index: number) => archive.getZxy(...tileIdToZxy((4 ** 4 - 1) / 3 + index))
    const readsFor = async (index: number) => {
      const before = reads.mock.calls.length
      expect((await tile(index))?.data.byteLength).toBe(1)
      return reads.mock.calls.length - before
    }
    return { reads, tile, readsFor }
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps only its recent sections: a worldwide archive’s would fill the server’s memory', async () => {
    const { readsFor } = openWithReads()

    await readsFor(0)
    // Its section is in memory: the tile alone is read.
    expect(await readsFor(0)).toBe(1)
    for (let index = 1; index < count; index++) await readsFor(index)
    // Its section has gone, and is read again with the tile.
    expect(await readsFor(0)).toBe(2)
    expect(await readsFor(count - 1)).toBe(1)
  })

  it('reads the header again after a read of it failed', async () => {
    const { reads, tile, readsFor } = openWithReads()
    reads.mockRejectedValueOnce(new Error('storage down'))

    await expect(tile(0)).rejects.toThrow('storage down')

    // The header with the root, the section, the tile.
    expect(await readsFor(0)).toBe(3)
  })

  it('keeps no failed section, so its limit still holds after the storage was down', async () => {
    const { reads, tile, readsFor } = openWithReads()
    await readsFor(0)
    for (let index = 1; index < count; index++) {
      reads.mockRejectedValueOnce(new Error('storage down'))
      await expect(tile(index)).rejects.toThrow('storage down')
    }

    for (let index = 1; index < count; index++) await readsFor(index)

    expect(await readsFor(1)).toBe(2)
  })

  it('reads the new header when the archive was replaced, and says so when that fails', async () => {
    const { reads, tile, readsFor } = openWithReads()
    await readsFor(0)
    reads.mockRejectedValueOnce(new EtagMismatch()).mockRejectedValueOnce(new Error('storage down'))

    await expect(tile(1)).rejects.toThrow('storage down')

    expect(await readsFor(1)).toBe(3)
  })

  it.each([
    ['/data/area.pmtiles', FileArchiveSource],
    ['s3://maps/planet.pmtiles', S3ArchiveSource],
    ['https://example.org/planet.pmtiles', FetchSource],
  ])('keeps the same limit for %s', (location, source) => {
    const archive = openArchive(location)

    expect(archive).toMatchObject({ cache: { maxCacheEntries: MAX_INDEX_ENTRIES } })
    const reads = (archive as unknown as { source: unknown }).source
    expect(reads).toBeInstanceOf(EndingSource)
    expect((reads as InstanceType<typeof EndingSource>).inner).toBeInstanceOf(source)
  })
})
