import JsZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { importBuildingEntrances, importBuildings } from './import-buildings.server'
import { writeNdjsonFile } from './ndjson-archive'

function archive(records: object[]) {
  const zip = new JsZip()
  writeNdjsonFile(zip, 'buildings', records)
  return zip
}

function record(overrides: Record<string, unknown>) {
  return {
    id: 1,
    number: '1',
    street: 'Rue de Paris',
    zip: '93260',
    latitude: null,
    longitude: null,
    active: true,
    inTerritory: true,
    inOpenData: false,
    prospectionDate: null,
    notes: '',
    importantNotes: '',
    ...overrides,
  }
}

async function importedLastSeen(records: object[]) {
  const created: { lastSeenInSourceAt: Date | null }[] = []
  const db = {
    building: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(({ data }: { data: { lastSeenInSourceAt: Date | null } }) => {
        created.push(data)
        return Promise.resolve({ id: created.length })
      }),
    },
  }
  await importBuildings(archive(records), db as never, { set: vi.fn() } as never, 42)
  return created.map(data => data.lastSeenInSourceAt)
}

describe('importBuildings — when a sync last listed the building', () => {
  it('keeps the date the archive carries', async () => {
    const [seen] = await importedLastSeen([
      record({ inOpenData: true, lastSeenInSourceAt: '2026-10-03T08:00:00.000Z' }),
    ])
    expect(seen?.toISOString()).toBe('2026-10-03T08:00:00.000Z')
  })

  it('keeps a building the archive says no sync ever listed undated', async () => {
    expect(await importedLastSeen([record({ inOpenData: false, lastSeenInSourceAt: null })])).toEqual([null])
  })

  it('reads an older archive like the migration did: listed means seen now, otherwise never', async () => {
    const [listed, handMade] = await importedLastSeen([
      record({ id: 1, number: '1', inOpenData: true }),
      record({ id: 2, number: '2', inOpenData: false }),
    ])
    expect(listed).toBeInstanceOf(Date)
    expect(handMade).toBeNull()
  })
})

describe('importBuildingEntrances — where the entrance is', () => {
  async function importedPosition(links: object[]) {
    const zip = archive([
      record({ id: 1, latitude: 48, longitude: 2 }),
      record({ id: 2, latitude: 50, longitude: 4 }),
      record({ id: 3 }),
    ])
    writeNdjsonFile(zip, 'building-entrances', [{ id: 7, kind: 'Residential', shopKind: '', notes: '' }])
    writeNdjsonFile(zip, 'building-entrance-links', links)
    const create = vi.fn(async (_: { data: { latitude: number | null; longitude: number | null } }) => ({ id: 70 }))
    await importBuildingEntrances(
      zip,
      { buildingEntrance: { create } } as never,
      { set: vi.fn() } as never,
      42,
      new Map(),
    )
    const { latitude, longitude } = create.mock.calls[0][0].data
    return [latitude, longitude]
  }
  const link = (buildingId: number, entranceId = 7) => ({ buildingId, entranceId })

  it('is the centre of its placed buildings, each counted once', async () => {
    expect(await importedPosition([link(1), link(1), link(1), link(2), link(3)])).toEqual([49, 3])
  })

  it('is nowhere without a placed building of its own', async () => {
    expect(await importedPosition([link(3), link(99), link(1, 8)])).toEqual([null, null])
  })

  it('reads 100,000 entrances and 200,000 links in seconds: neither is searched once per row of the other', async () => {
    const ids = Array.from({ length: 100_000 }, (_, index) => index + 1)
    const zip = archive(ids.map(id => record({ id, latitude: 48, longitude: 2 })))
    writeNdjsonFile(
      zip,
      'building-entrances',
      ids.map(id => ({ id, kind: 'Residential', shopKind: '', notes: '' })),
    )
    writeNdjsonFile(zip, 'building-entrance-links', [...ids.map(id => link(id, 1)), ...ids.map(id => link(id, id))])
    const create = vi.fn(async (_: object) => ({ id: 1 }))
    await importBuildingEntrances(
      zip,
      { buildingEntrance: { create } } as never,
      { set: vi.fn() } as never,
      42,
      new Map(),
    )
    expect(create).toHaveBeenCalledTimes(100_000)
  }, 10_000)
})
