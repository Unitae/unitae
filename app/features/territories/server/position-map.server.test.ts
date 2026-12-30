import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerritoryPosition } from '~/features/territories/model/position-map'
import { EXTENT, type Feature, LINE, POLYGON, tileOf } from '~/tests/helpers/vector-tile-fixture'

vi.mock('~/shared/infra/logger.server', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const { default: logger } = await import('~/shared/infra/logger.server')
const { drawPositionMap } = await import('./position-map.server')

const CLOSED = /^M.+Z$/
const SIZE = { width: 270, height: 380 }
const around = (reach: number) => [
  { lat: 45.77 - reach, lng: 4.83 - reach },
  { lat: 45.77 - reach, lng: 4.83 + reach },
  { lat: 45.77 + reach, lng: 4.83 + reach },
  { lat: 45.77 + reach, lng: 4.83 - reach },
]
const MIDDLE = { lat: 45.77, lng: 4.83 }
const TOWN: TerritoryPosition = { marker: MIDDLE, areas: [{ color: '#C2175B', points: around(0.02) }] }
const REGION: TerritoryPosition = { marker: null, areas: [{ color: null, points: around(0.3) }] }

const ground = (layer: string, properties: Feature['properties']): Feature => ({
  layer,
  type: POLYGON,
  properties,
  points: [
    [0, 0],
    [EXTENT, 0],
    [EXTENT, EXTENT],
    [0, EXTENT],
  ],
})
const line = (layer: string, properties: Feature['properties']): Feature => ({
  layer,
  type: LINE,
  properties,
  points: [
    [0, 2048],
    [EXTENT, 2048],
  ],
})
const place = (properties: Feature['properties'], at: [number, number] = [2048, 2048]): Feature => ({
  layer: 'places',
  type: 1,
  properties,
  points: [at],
})
const storeOf = (tile: Awaited<ReturnType<typeof tileOf>> | null) => ({
  maxZoom: async () => 15,
  tile: vi.fn(async () => tile),
})
const painted = async (feature: Feature, position = TOWN) => {
  const map = await drawPositionMap(position, SIZE, 'fr', storeOf(await tileOf([feature])))
  return Object.entries(map?.shapes ?? {}).flatMap(([name, path]) => (path === '' ? [] : [name]))
}

beforeEach(() => vi.clearAllMocks())

describe('drawPositionMap', () => {
  it.each([
    ['park', ground('landuse', { kind: 'forest' })],
    ['water', ground('water', { kind: 'ocean' })],
    ['river', line('water', { kind: 'river' })],
    ['street', line('roads', { kind: 'minor_road' })],
    ['rail', line('roads', { kind: 'rail' })],
    ['boundary', line('boundaries', { kind: 'locality' })],
    ['road', line('roads', { kind: 'major_road', kind_detail: 'tertiary' })],
    ['mainRoad', line('roads', { kind: 'major_road', kind_detail: 'primary' })],
    ['motorway', line('roads', { kind: 'highway' })],
  ])('paints as %s only', async (shape, feature) => {
    expect(await painted(feature)).toEqual([shape])
  })

  it.each([
    ground('landuse', { kind: 'industrial' }),
    ground('buildings', { kind: 'building' }),
    line('water', { kind: 'stream' }),
    line('roads', { kind: 'path' }),
    line('roads', { kind: 'minor_road', kind_detail: 'service' }),
    line('roads', { kind: 'highway', is_tunnel: true }),
  ])('leaves out what says nothing of where one is: $layer $properties', async feature => {
    expect(await painted(feature)).toEqual([])
  })

  it('leaves the streets and the limits of the villages out of a region', async () => {
    expect(await painted(line('roads', { kind: 'minor_road' }), REGION)).toEqual([])
    expect(await painted(line('boundaries', { kind: 'locality' }), REGION)).toEqual([])
    expect(await painted(line('roads', { kind: 'highway' }), REGION)).toEqual(['motorway'])
  })

  it('puts the territory and the areas on the paper, in the middle and whole', async () => {
    const store = storeOf(await tileOf([line('roads', { kind: 'highway' })]))
    const map = await drawPositionMap(TOWN, SIZE, 'fr', store)

    expect(map?.marker?.map(Math.round)).toEqual([135, 190])
    expect(map?.areas).toEqual([{ color: '#C2175B', path: expect.stringMatching(CLOSED) }])
    expect(map?.reach).toBe('town')
    expect((await drawPositionMap(REGION, SIZE, 'fr', store))?.reach).toBe('region')
  })

  it('keeps a territory far from the congregation on the page', async () => {
    const away = { ...TOWN, marker: { lat: 45.77, lng: 5.4 } }
    const map = await drawPositionMap(away, SIZE, 'fr', storeOf(await tileOf([line('roads', { kind: 'highway' })])))

    expect(map?.marker?.[0]).toBeGreaterThan(200)
    expect(map?.marker?.[0]).toBeLessThan(SIZE.width)
  })

  it('shows a place alone with its district', async () => {
    const store = storeOf(await tileOf([line('roads', { kind: 'minor_road' })]))
    const map = await drawPositionMap({ marker: MIDDLE, areas: [] }, SIZE, 'fr', store)

    expect(map).toMatchObject({ reach: 'district', areas: [], marker: [135, 190] })
    expect(store.tile).toHaveBeenCalledWith(14, expect.any(Number), expect.any(Number))
  })

  it("names the places in the reader's language, by their size, and none in letters the font lacks", async () => {
    const name = async (properties: Feature['properties'], locale = 'fr') => {
      const tile = await tileOf([place(properties)])
      const map = await drawPositionMap(REGION, SIZE, locale, storeOf(tile))
      return map?.names[0]
    }
    const lyon = { kind: 'locality', kind_detail: 'city', name: 'Lyon', 'name:pt': 'Lião' }

    expect(await name(lyon, 'pt-PT')).toMatchObject({ name: 'Lião' })
    expect(await name(lyon)).toMatchObject({ name: 'Lyon' })
    expect(await name({ kind: 'neighbourhood', name: 'Gerland' })).toMatchObject({ rank: 'district' })
    // A gate of Paris is a « locality » without being a village.
    expect(await name({ kind: 'locality', kind_detail: 'locality', name: 'Porte Dorée' })).toMatchObject({
      rank: 'district',
    })
    expect(await name({ kind: 'region', name: 'Rhône' })).toBeUndefined()
    expect(await name({ kind: 'locality', kind_detail: 'town', name: '中央' })).toBeUndefined()
  })

  it('has no page without a base map', async () => {
    expect(await drawPositionMap(TOWN, SIZE, 'fr', null)).toBeNull()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('has no page, and says so in the logs, when the base map does not cover the territory or cannot be read', async () => {
    expect(await drawPositionMap(TOWN, SIZE, 'fr', storeOf(null))).toBeNull()
    expect(logger.warn).toHaveBeenLastCalledWith(
      expect.stringContaining('does not cover'),
      expect.objectContaining({ missing: expect.arrayContaining([expect.any(String)]) }),
    )
    const down = { maxZoom: () => Promise.reject(new Error('bucket down')), tile: async () => null }
    expect(await drawPositionMap(TOWN, SIZE, 'fr', down)).toBeNull()
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })
})
