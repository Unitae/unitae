import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { PbfWriter } from 'pbf'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { printFrame } from '~/features/territories/model/print-map'

vi.mock('~/shared/infra/logger.server', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const { default: logger } = await import('~/shared/infra/logger.server')
const { drawZoneMap } = await import('./print-map.server')

const SIZE = { width: 250, height: 340 }
// A neighbourhood: at the size it prints, a tile is about as wide as the paper.
const ZONE = [
  { lat: 45.767, lng: 4.8255 },
  { lat: 45.767, lng: 4.8345 },
  { lat: 45.773, lng: 4.8345 },
  { lat: 45.773, lng: 4.8255 },
]
const EXTENT = 4096
const DRAWN = /^M/
const CLOSED = /^M.+Z$/
const LINE = 2
const POLYGON = 3

interface Feature {
  layer: string
  type: number
  properties: Record<string, string>
  points: [number, number][]
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31)

/** A made-up vector tile, written as the format's specification says. */
async function tileOf(features: Feature[]) {
  const tile = new PbfWriter()
  for (const name of new Set(features.map(feature => feature.layer))) {
    const mine = features.filter(feature => feature.layer === name)
    const pairs = mine.flatMap(feature => Object.entries(feature.properties))
    tile.writeMessage(
      3,
      (_, layer) => {
        layer.writeVarintField(15, 2)
        layer.writeStringField(1, name)
        let tag = 0
        for (const { type, properties, points } of mine) {
          const tags = Object.keys(properties).flatMap(() => [tag, tag++])
          let last = [0, 0]
          const moves = points.map(([x, y]) => {
            const move = [zigzag(x - last[0]), zigzag(y - last[1])]
            last = [x, y]
            return move
          })
          const geometry = [9, ...moves[0], ((moves.length - 1) << 3) | 2, ...moves.slice(1).flat()]
          layer.writeMessage(
            2,
            (__, feature) => {
              feature.writePackedVarint(2, tags)
              feature.writeVarintField(3, type)
              feature.writePackedVarint(4, type === POLYGON ? [...geometry, 15] : geometry)
            },
            null,
          )
        }
        for (const [key] of pairs) layer.writeStringField(3, key)
        for (const [, value] of pairs) layer.writeMessage(4, (__, v) => v.writeStringField(1, value), null)
        layer.writeVarintField(5, EXTENT)
      },
      null,
    )
  }
  return { data: new Uint8Array(await promisify(gzip)(tile.finish())), encoding: 'gzip' as const }
}

const whole: [number, number][] = [
  [0, 0],
  [EXTENT, 0],
  [EXTENT, EXTENT],
  [0, EXTENT],
]
const across = (y: number): [number, number][] => [
  [0, y],
  [EXTENT, y],
]
const polygon = (layer: string, kind: string): Feature => ({
  layer,
  type: POLYGON,
  properties: { kind },
  points: whole,
})
const road = (properties: Record<string, string>, y = 2048): Feature => ({
  layer: 'roads',
  type: LINE,
  properties,
  points: across(y),
})

const storeOf = (tile: Awaited<ReturnType<typeof tileOf>> | null) => ({
  maxZoom: async () => 15,
  tile: vi.fn(async () => tile),
})

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.useRealTimers())

describe('drawZoneMap', () => {
  it('paints each kind of ground and road, and leaves the rest out', async () => {
    const tile = await tileOf([
      polygon('landuse', 'park'),
      polygon('water', 'river'),
      polygon('buildings', 'building'),
      road({ kind: 'major_road' }),
      road({ kind: 'minor_road' }),
      road({ kind: 'path' }),
      road({ kind: 'rail' }),
    ])
    const store = storeOf(tile)
    const map = await drawZoneMap(ZONE, SIZE, 'fr', store)

    for (const path of Object.values(map?.shapes ?? { missing: '' })) expect(path).toMatch(DRAWN)
    // The middle of the zone is on this one, counted from the west and from the north.
    expect(store.tile).toHaveBeenCalledWith(15, 16823, 11687)
    expect(map?.zone).toMatch(CLOSED)
  })

  it.each([
    ['park', polygon('landuse', 'park')],
    ['water', polygon('water', 'river')],
    ['building', polygon('buildings', 'building')],
    ['park', polygon('landuse', 'forest')],
    ['majorRoad', road({ kind: 'medium_road' })],
    ['majorRoad', road({ kind: 'highway' })],
    ['minorRoad', road({ kind: 'minor_road' })],
    ['minorRoad', road({ kind: 'minor_road', is_tunnel: 'true' })],
    ['minorRoad', road({ kind: 'other', kind_detail: 'living_street' })],
    ['minorRoad', road({ kind: 'path', kind_detail: 'pedestrian' })],
    ['path', road({ kind: 'path', kind_detail: 'footway' })],
    ['path', road({ kind: 'minor_road', kind_detail: 'service' })],
    ['rail', road({ kind: 'rail' })],
  ])('paints as %s only', async (shape, feature) => {
    const ignored = [
      polygon('landuse', 'industrial'),
      polygon('pois', 'cafe'),
      // A stream drawn as a line has no surface to fill.
      { ...road({ kind: 'stream' }), layer: 'water' },
      road({ kind: 'ferry' }),
      road({ kind: 'major_road', is_tunnel: 'true' }),
      road({ kind: 'rail', is_tunnel: 'true' }),
    ]
    const map = await drawZoneMap(ZONE, SIZE, 'fr', storeOf(await tileOf([feature, ...ignored])))

    const painted = Object.entries(map?.shapes ?? {}).filter(([, path]) => path !== '')
    expect(painted.map(([name]) => name)).toEqual([shape])
  })

  it('puts what each tile holds at its place on the paper', async () => {
    const quarter = EXTENT / 4
    const map = await drawZoneMap(ZONE, SIZE, 'fr', storeOf(await tileOf([road({ kind: 'minor_road' }, quarter)])))
    const { tiles, zoom, toPage } = printFrame(ZONE, SIZE, 15)
    const side = 2 ** zoom
    const lines = tiles.map(({ at: [x, y] }) =>
      [toPage(x / side, (y + 0.25) / side), toPage((x + 1) / side, (y + 0.25) / side)]
        .map(place => place.map(length => length.toFixed(1)).join(' '))
        .join('L'),
    )
    const drawn = (map?.shapes.minorRoad ?? '').split('M').slice(1)

    // Some of the tiles' roads lie off the paper. An open line: a street doesn't come back to its start.
    expect(new Set(drawn.map(line => line.split(' ')[1])).size).toBeGreaterThan(1)
    expect(lines).toEqual(expect.arrayContaining(drawn))
  })

  it('leaves the buildings out of a wide map, and draws its streets thinner', async () => {
    const tile = await tileOf([polygon('buildings', 'building'), road({ kind: 'minor_road' })])
    const wide = ZONE.map(({ lat, lng }) => ({ lat: 45.77 + (lat - 45.77) * 5, lng: 4.83 + (lng - 4.83) * 5 }))
    const near = await drawZoneMap(ZONE, SIZE, 'fr', storeOf(tile))
    const far = await drawZoneMap(wide, SIZE, 'fr', storeOf(tile))

    expect(far?.shapes.building).toBe('')
    expect(far?.strokeScale).toBeLessThan(near?.strokeScale ?? 0)
  })

  it("names the streets in the reader's language, or as they are known there", async () => {
    const tile = await tileOf([
      road({ kind: 'minor_road', name: 'Local', 'name:pt': 'Rua' }, 1000),
      road({ kind: 'minor_road', name: 'Sentier', kind_detail: 'service' }, 3000),
    ])

    const names = async (locale: string) => {
      const map = await drawZoneMap(ZONE, SIZE, locale, storeOf(tile))
      return map?.labels.map(label => label.name)
    }
    expect(await names('pt-PT')).toEqual(['Rua'])
    expect(await names('fr')).toEqual(['Local'])
  })

  it('names the streets people live on, and none in letters the font lacks', async () => {
    const tile = await tileOf([
      road({ kind: 'path', kind_detail: 'pedestrian', name: 'Rue Émile-Zola' }, 800),
      road({ kind: 'minor_road', name: 'Οδός 28ης Οκτωβρίου' }, 1600),
      road({ kind: 'minor_road', name: 'Chemin rural n° 12' }, 2000),
      road({ kind: 'minor_road', name: 'вулиця Шевченка' }, 1200),
      road({ kind: 'minor_road', name: 'Rue 中央' }, 3600),
      road({ kind: 'minor_road', name: 'شارع الحسن' }, 2400),
      road({ kind: 'minor_road', name: 'Rue ١٢ Mai' }, 2800),
      road({ kind: 'minor_road', name: '中央通り' }, 3200),
    ])
    const map = await drawZoneMap(ZONE, SIZE, 'fr', storeOf(tile))

    expect(map?.labels.map(label => label.name).sort()).toEqual([
      'Chemin rural n° 12',
      'Rue Émile-Zola',
      'Οδός 28ης Οκτωβρίου',
      'вулиця Шевченка',
    ])
  })

  it('treats a street as a main one as soon as part of it is, whichever part comes first', async () => {
    const parts = [
      road({ kind: 'minor_road', name: 'Avenue A' }, 2000),
      road({ kind: 'major_road', name: 'Avenue A' }, 2000),
      road({ kind: 'minor_road', name: 'Rue Longue' }, 2060),
    ]
    for (const order of [parts, [...parts].reverse()]) {
      const map = await drawZoneMap(ZONE, SIZE, 'fr', storeOf(await tileOf(order)))
      expect(map?.labels.map(label => label.name)).toEqual(['Avenue A'])
    }
  })

  it('has no map without a base map', async () => {
    expect(await drawZoneMap(ZONE, SIZE, 'fr', null)).toBeNull()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  // A map with a hole where the zone is would leave the publisher with neither streets nor addresses.
  it('has no map, and says so in the logs, when the base map does not cover the zone', async () => {
    const tile = await tileOf([road({ kind: 'minor_road' })])
    const onlyWest = { maxZoom: async () => 15, tile: async (_z: number, x: number) => (x === 16823 ? tile : null) }
    const nothing = storeOf(await tileOf([road({ kind: 'ferry' })]))

    expect(await drawZoneMap(ZONE, SIZE, 'fr', storeOf(null))).toBeNull()
    expect(await drawZoneMap(ZONE, SIZE, 'fr', onlyWest)).toBeNull()
    expect(logger.warn).toHaveBeenLastCalledWith(
      expect.stringContaining('does not cover'),
      expect.objectContaining({ zoom: 15, missing: expect.arrayContaining(['16824/11687']) }),
    )
    expect(await drawZoneMap(ZONE, SIZE, 'fr', nothing)).toBeNull()
    expect(logger.warn).toHaveBeenCalledTimes(3)
  })

  it('still has one when only the margin around the zone is missing', async () => {
    const tile = await tileOf([road({ kind: 'minor_road' })])
    const onlyWest = { maxZoom: async () => 15, tile: async (_z: number, x: number) => (x === 16823 ? tile : null) }
    // Ends just before the next tile, which the paper shows.
    const west = ZONE.map(({ lat, lng }) => ({ lat, lng: lng - 0.0009 }))

    expect(await drawZoneMap(west, SIZE, 'fr', onlyWest)).not.toBeNull()
  })

  it('looks at the rows of tiles as well as the columns', async () => {
    // Near the bottom of its tile, so that the paper shows it.
    const tile = await tileOf([road({ kind: 'minor_road' }, EXTENT - 300)])
    const upTo = (row: number) => ({
      maxZoom: async () => 15,
      tile: async (...at: number[]) => (at[2] <= row ? tile : null),
    })
    // The latitude of the edge between the rows 11686 and 11687.
    const edge = (Math.atan(Math.sinh(Math.PI * (1 - (2 * 11687) / 2 ** 15))) * 180) / Math.PI
    const at = (south: number, north: number) =>
      [
        [south, 4.829],
        [south, 4.831],
        [north, 4.831],
        [north, 4.829],
      ].map(([lat, lng]) => ({ lat, lng }))

    expect(await drawZoneMap(at(edge - 0.002, edge + 0.002), SIZE, 'fr', upTo(11686))).toBeNull()
    expect(await drawZoneMap(at(edge + 0.0002, edge + 0.004), SIZE, 'fr', upTo(11686))).not.toBeNull()
  })

  const never = () => new Promise<never>(() => {})
  it.each([
    ['its tiles', { maxZoom: async () => 15, tile: never }],
    ['its header', { maxZoom: never, tile: async () => null }],
  ])('waits eight seconds, no more, for a base map that keeps %s to itself', async (_, silent) => {
    vi.useFakeTimers()
    const done = vi.fn()
    void drawZoneMap(ZONE, SIZE, 'fr', silent).then(done)

    await vi.advanceTimersByTimeAsync(7900)
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(done).toHaveBeenCalledWith(null)
    expect(logger.warn).toHaveBeenCalledOnce()
  })

  it('has no map, and says so in the logs, when the base map cannot be read', async () => {
    const down = { maxZoom: () => Promise.reject(new Error('bucket down')), tile: async () => null }
    const broken = storeOf({ data: new Uint8Array([1, 2, 3]), encoding: 'gzip' })

    expect(await drawZoneMap(ZONE, SIZE, 'fr', down)).toBeNull()
    expect(await drawZoneMap(ZONE, SIZE, 'fr', broken)).toBeNull()
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })
})
