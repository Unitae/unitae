import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { EXTENT, type Feature, LINE, tileOf } from '~/tests/helpers/vector-tile-fixture'

vi.mock('~/shared/infra/logger.server', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const { default: logger } = await import('~/shared/infra/logger.server')
const { findRoadPath } = await import('./road-path.server')

const [COLUMN, ROW] = [16823, 11687]
/** A place in the tile above, or in those around it, from its corner: 1 is its width, some 850 m. */
const placeIn = (x: number, y: number): ZonePoint => ({
  lng: ((COLUMN + x) / 2 ** 15) * 360 - 180,
  lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ROW + y)) / 2 ** 15))) * 180) / Math.PI,
})
const road = (properties: Feature['properties'], points: [number, number][]): Feature => ({
  layer: 'roads',
  type: LINE,
  properties,
  points: points.map(([x, y]) => [x * EXTENT, y * EXTENT]),
})
const STREET = { kind: 'minor_road', kind_detail: 'residential' }
const BEND: [number, number][] = [
  [0.25, 0.5],
  [0.5, 0.625],
  [0.75, 0.5],
]
type Tile = Awaited<ReturnType<typeof tileOf>>

const storeOf = async (tiles: Record<string, Feature[]>, maxZoom = 15) => {
  const made = new Map<string, Tile>()
  for (const [key, features] of Object.entries(tiles)) made.set(key, await tileOf(features))
  return {
    maxZoom: async () => maxZoom,
    tile: vi.fn(async (_z: number, x: number, y: number) => made.get(`${x - COLUMN},${y - ROW}`) ?? null),
  }
}

beforeEach(() => vi.clearAllMocks())

describe('findRoadPath', () => {
  it('reads the street from the base map', async () => {
    const store = await storeOf({ '0,0': [road(STREET, BEND)] })
    const answer = await findRoadPath(placeIn(0.25, 0.5), placeIn(0.75, 0.5), store)
    expect(answer).toMatchObject({ found: true })
    const path = answer?.found ? answer.path : []
    expect(path).toHaveLength(3)
    expect(path[1].lat).toBeCloseTo(placeIn(0.5, 0.625).lat, 6)
    expect(path[1].lng).toBeCloseTo(placeIn(0.5, 0.625).lng, 6)
  })

  it('goes on from one tile to the next, though both hold a little of the other', async () => {
    const store = await storeOf({
      '0,0': [
        road(STREET, [
          [0.75, 0.5],
          [1.0625, 0.5],
        ]),
      ],
      '1,0': [
        road(STREET, [
          [-0.0625, 0.5],
          [0.25, 0.75],
        ]),
      ],
    })
    // The second tile's road crosses the border lower than the first's ends: only what lies in its own tile counts.
    expect(await findRoadPath(placeIn(0.75, 0.5), placeIn(1.25, 0.75), store)).toEqual({ found: false, why: 'no-road' })

    const joined = await storeOf({
      '0,0': [
        road(STREET, [
          [0.75, 0.5],
          [1.0625, 0.5],
        ]),
      ],
      '1,0': [
        road(STREET, [
          [-0.0625, 0.5],
          [0.25, 0.5],
        ]),
      ],
    })
    const answer = await findRoadPath(placeIn(0.75, 0.5), placeIn(1.25, 0.5), joined)
    expect(answer?.found && answer.path).toHaveLength(2)
  })

  it.each([
    ['a motorway', { kind: 'highway' }],
    ['a tunnel', { kind: 'minor_road', is_tunnel: true }],
    ['a railway', { kind: 'rail' }],
    ['a corridor', { kind: 'path', kind_detail: 'corridor' }],
  ])('never follows %s', async (_what, properties) => {
    const store = await storeOf({ '0,0': [road(properties, BEND)] })
    expect(await findRoadPath(placeIn(0.25, 0.5), placeIn(0.75, 0.5), store)).toEqual({ found: false, why: 'no-road' })
  })

  it('takes a pedestrian street for a street, and a footpath when it is all there is', async () => {
    for (const kind_detail of ['pedestrian', 'footway']) {
      const store = await storeOf({ '0,0': [road({ kind: 'path', kind_detail }, BEND)] })
      expect(await findRoadPath(placeIn(0.25, 0.5), placeIn(0.75, 0.5), store)).toMatchObject({ found: true })
    }
  })

  it('says when the points are too far apart, without reading the map', async () => {
    const store = await storeOf({})
    expect(await findRoadPath(placeIn(0, 0), placeIn(4, 0), store)).toEqual({ found: false, why: 'too-far' })
    expect(store.tile).not.toHaveBeenCalled()
  })

  it('does not read a world of tiles near a pole', async () => {
    const store = await storeOf({})
    const answer = await findRoadPath({ lat: 84.9, lng: 0 }, { lat: 84.9, lng: 0.19 }, store)
    expect(answer).toEqual({ found: false, why: 'too-far' })
    expect(store.tile).not.toHaveBeenCalled()
  })

  it('knows nothing without a base map, or with one that lacks the small streets', async () => {
    expect(await findRoadPath(placeIn(0, 0), placeIn(0.5, 0), null)).toBeNull()
    expect(await findRoadPath(placeIn(0, 0), placeIn(0.5, 0), await storeOf({}, 14))).toBeNull()
  })

  it('fails when the base map can’t be read', async () => {
    const store = { maxZoom: async () => 15, tile: () => Promise.reject(new Error('gone')) }
    await expect(findRoadPath(placeIn(0, 0), placeIn(0.5, 0), store)).rejects.toThrow('gone')
  })

  it('keeps to the street beside a nearer footpath, not beside a nearer pedestrian street', async () => {
    const both = async (kind_detail: string) => {
      const store = await storeOf({
        '0,0': [
          road(STREET, [
            [0.25, 0.5],
            [0.75, 0.5],
          ]),
          road({ kind: 'path', kind_detail }, [
            [0.25, 0.51],
            [0.75, 0.51],
          ]),
        ],
      })
      const answer = await findRoadPath(placeIn(0.25, 0.511), placeIn(0.75, 0.511), store)
      return answer?.found ? answer.path[0].lat : null
    }
    expect(await both('footway')).toBeCloseTo(placeIn(0, 0.5).lat, 5)
    expect(await both('pedestrian')).toBeCloseTo(placeIn(0, 0.51).lat, 5)
  })
  it('follows a road that swings into the next tile', async () => {
    const store = await storeOf({
      '0,0': [
        road(STREET, [
          [0.94, 0.45],
          [1, 0.45],
        ]),
        road(STREET, [
          [1, 0.55],
          [0.94, 0.55],
        ]),
      ],
      '1,0': [
        road(STREET, [
          [0, 0.45],
          [0.01, 0.45],
          [0.01, 0.55],
          [0, 0.55],
        ]),
      ],
    })
    expect(await findRoadPath(placeIn(0.94, 0.45), placeIn(0.94, 0.55), store)).toMatchObject({ found: true })
  })
  it('reads up to 2 km apart, far north too', async () => {
    const store = await storeOf({})
    const side = (m: number) =>
      [
        { lat: 69, lng: 25 },
        { lat: 69 + m / 111320, lng: 25 },
      ] as const
    await findRoadPath(...side(1980), store)
    expect(store.tile).toHaveBeenCalled()
    expect(await findRoadPath(...side(2020), store)).toEqual({ found: false, why: 'too-far' })
  })
  it('gives up on a base map that never answers', async () => {
    vi.useFakeTimers()
    try {
      const store = { maxZoom: async () => 15, tile: () => new Promise<never>(() => undefined) }
      const asked = expect(findRoadPath(placeIn(0, 0), placeIn(0.5, 0), store)).rejects.toThrow('in time')
      await vi.advanceTimersByTimeAsync(8000)
      await asked
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not take a place the base map lacks for one without roads', async () => {
    expect(await findRoadPath(placeIn(0, 0), placeIn(0.5, 0), await storeOf({}))).toBeNull()
    const partly = await storeOf({ '0,0': [road({ kind: 'rail' }, BEND)] })
    expect(await findRoadPath(placeIn(0.25, 0.5), placeIn(0.75, 0.5), partly)).toEqual({ found: false, why: 'no-road' })
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })
})
