import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POSITION_FRAME, type TerritoryPosition } from '~/features/territories/model/position-map'
import { printFrame } from '~/features/territories/model/print-map'
import { EXTENT, type Feature, LINE, POLYGON, tileOf } from '~/tests/helpers/vector-tile-fixture'

vi.mock('~/shared/infra/logger.server', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const { default: logger } = await import('~/shared/infra/logger.server')
const { drawPositionMap } = await import('./position-map.server')

const CLOSED = /^M.+Z$/
const HEIGHTS = /[ML][-\d.]+ ([-\d.]+)/g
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
const MOTORWAY = line('roads', { kind: 'highway' })
const storeOf = (tile: Awaited<ReturnType<typeof tileOf>> | null) => ({
  maxZoom: async () => 15,
  tile: vi.fn(async () => tile),
})
/** What a feature is painted as, beside a motorway: a map that shows nothing is refused. */
const painted = async (feature: Feature, position = TOWN) => {
  const map = await drawPositionMap(position, SIZE, 'fr', storeOf(await tileOf([MOTORWAY, feature])))
  const shapes = Object.entries(map?.shapes ?? {}).filter(([, path]) => path !== '')
  return Object.fromEntries(shapes)
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.useRealTimers())

describe('drawPositionMap', () => {
  it.each([
    ['park', ground('landuse', { kind: 'forest' })],
    ['water', ground('water', { kind: 'ocean' })],
    ['river', line('water', { kind: 'river' })],
    ['street', line('roads', { kind: 'minor_road' })],
    ['street', line('roads', { kind: 'path', kind_detail: 'pedestrian' })],
    ['street', line('roads', { kind: 'other', kind_detail: 'living_street' })],
    ['rail', line('roads', { kind: 'rail' })],
    ['boundary', line('boundaries', { kind: 'locality' })],
    ['road', line('roads', { kind: 'major_road', kind_detail: 'tertiary' })],
    ['road', line('roads', { kind: 'medium_road' })],
    ['mainRoad', line('roads', { kind: 'major_road', kind_detail: 'primary' })],
    ['mainRoad', line('roads', { kind: 'major_road', kind_detail: 'trunk' })],
  ])('paints as %s only, closed when it is a surface', async (shape, feature) => {
    const { motorway, ...others } = await painted(feature)
    expect(motorway).not.toMatch(CLOSED)
    expect(Object.keys(others)).toEqual([shape])
    expect(CLOSED.test(others[shape])).toBe(feature.type === POLYGON)
  })

  const tiny = ground('landuse', { kind: 'park' })
  tiny.points = [
    [2000, 2000],
    [2010, 2000],
    [2010, 2010],
  ]
  it.each([
    ground('landuse', { kind: 'industrial' }),
    ground('buildings', { kind: 'building' }),
    line('water', { kind: 'stream' }),
    line('roads', { kind: 'path' }),
    line('roads', { kind: 'minor_road', kind_detail: 'service' }),
    line('roads', { kind: 'major_road', is_tunnel: true }),
    tiny,
  ])('leaves out what says nothing of where one is: $layer $properties', async feature => {
    expect(Object.keys(await painted(feature))).toEqual(['motorway'])
  })

  it('leaves the streets and the limits of the villages out of a region', async () => {
    expect(Object.keys(await painted(line('roads', { kind: 'minor_road' }), REGION))).toEqual(['motorway'])
    expect(Object.keys(await painted(line('boundaries', { kind: 'locality' }), REGION))).toEqual(['motorway'])
  })

  it('puts what each tile holds at its place on the paper', async () => {
    const quarter = line('roads', { kind: 'highway' })
    quarter.points = [
      [0, EXTENT / 4],
      [EXTENT, EXTENT / 4],
    ]
    const map = await drawPositionMap(TOWN, SIZE, 'fr', storeOf(await tileOf([quarter])))
    const frame = printFrame([...around(0.02), MIDDLE], SIZE, 15, POSITION_FRAME)
    const rows = frame.tiles.map(({ at: [, y] }) => frame.toPage(0, (y + 0.25) / 2 ** frame.zoom)[1].toFixed(1))
    const drawn = [...(map?.shapes.motorway ?? '').matchAll(HEIGHTS)].map(([, y]) => y)

    expect(new Set(drawn).size).toBeGreaterThan(1)
    expect(rows).toEqual(expect.arrayContaining(drawn))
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

  it("names the places in the reader's language, and none in letters the font lacks", async () => {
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

  const named = async (places: Feature[], position = REGION) => {
    const map = await drawPositionMap(position, SIZE, 'fr', storeOf(await tileOf(places)))
    return map?.names ?? []
  }

  it('tells a city from a town by the people who live there, and keeps the larger of two that touch', async () => {
    const town = (name: string, rank: string) =>
      place({ kind: 'locality', kind_detail: 'town', name, population_rank: rank })

    expect((await named([town('Oullins', '7')]))[0].rank).toBe('city')
    expect((await named([town('Oullins', '6')]))[0].rank).toBe('town')
    expect((await named([town('Mions', '3'), town('Bron', '5')])).map(({ name }) => name)).toEqual(['Bron'])
  })

  it('names a district before a lawn, which the base map rates above it', async () => {
    const lawn = place({ kind: 'locality', kind_detail: 'locality', name: 'Pelouse', population_rank: '3' })
    const quarter = place({ kind: 'macrohood', kind_detail: 'quarter', name: 'Gerland', population_rank: '1' })

    expect((await named([lawn, quarter])).map(({ name }) => name)).toEqual(['Gerland'])
  })

  it('writes no name under the marker', async () => {
    const { zoom } = printFrame([MIDDLE], SIZE, 15, POSITION_FRAME)
    const inTile = (part: number) => Math.round((part * 2 ** zoom - Math.floor(part * 2 ** zoom)) * EXTENT)
    const x = inTile((MIDDLE.lng + 180) / 360)
    const y = inTile((1 - Math.asinh(Math.tan((MIDDLE.lat * Math.PI) / 180)) / Math.PI) / 2)
    const here = [place({ kind: 'neighbourhood', name: 'Ici' }, [x, y])]
    const alone = { marker: MIDDLE, areas: [] }
    const at = (names: { x: number; y: number }[]) => names.filter(name => Math.hypot(name.x - 135, name.y - 190) < 5)

    expect(at(await named(here, alone))).toEqual([])
    // The same place, without a marker on it.
    expect(at(await named(here, { marker: null, areas: [{ color: null, points: around(0.0001) }] }))).toHaveLength(1)
  })

  /** Answers for every tile but those of a list, and says which were asked for. */
  const without = async (gone: string[]) => {
    const tile = await tileOf([MOTORWAY])
    const asked: string[] = []
    const store = {
      maxZoom: async () => 15,
      tile: async (_zoom: number, x: number, y: number) => {
        asked.push(`${x}/${y}`)
        return gone.includes(`${x}/${y}`) ? null : tile
      },
    }
    return { store, asked }
  }
  // A map file may be cut to the shape of the boundary: the corners around it are then missing.
  const DIAMOND: TerritoryPosition = {
    marker: MIDDLE,
    areas: [
      {
        color: null,
        points: [
          { lat: 45.77, lng: 4.7 },
          { lat: 45.86, lng: 4.83 },
          { lat: 45.77, lng: 4.96 },
          { lat: 45.68, lng: 4.83 },
        ],
      },
    ],
  }

  /** The tiles the logs call missing when one is gone, the page being drawn all the same. */
  const missingWithout = async (position: TerritoryPosition, gone: string) => {
    vi.mocked(logger.warn).mockClear()
    expect(await drawPositionMap(position, SIZE, 'fr', (await without([gone])).store)).not.toBeNull()
    const said = vi.mocked(logger.warn).mock.calls as unknown as [string, { missing: string[] }][]
    return said.map(([, { missing }]) => missing)
  }

  it('says in the logs which tiles showing a part of the territory are missing, and only those', async () => {
    const { store, asked } = await without([])
    await drawPositionMap(DIAMOND, SIZE, 'fr', store)
    expect(logger.warn).not.toHaveBeenCalled()
    const shown = [...DIAMOND.areas[0].points, MIDDLE]
    const { tiles, zoom } = printFrame(shown, SIZE, 15, POSITION_FRAME)
    // The tile of each corner of the boundary, and the middle one, which no edge has to cross.
    const holding = shown.map(({ lat, lng }) => {
      const x = Math.floor(((lng + 180) / 360) * 2 ** zoom)
      const y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** zoom)
      return `${x}/${y}`
    })

    expect(asked).toHaveLength(tiles.length)
    const silent: string[] = []
    for (const gone of asked) {
      const said = await missingWithout(DIAMOND, gone)
      if (said.length === 0) silent.push(gone)
      else expect(said).toEqual([[gone]])
    }
    expect(silent.length).toBeGreaterThan(0)
    for (const gone of holding) expect(silent).not.toContain(gone)
  })

  it('counts a tile that lies whole inside the boundary, though no edge crosses it', async () => {
    // A little more than one tile, so that the map is drawn at its zoom.
    const [x, y, zoom] = [2103, 1461, 12]
    const at = (column: number, row: number) => ({
      lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / 2 ** zoom))) * 180) / Math.PI,
      lng: (column / 2 ** zoom) * 360 - 180,
    })
    const square = [at(x - 0.1, y - 0.1), at(x + 1.1, y - 0.1), at(x + 1.1, y + 1.1), at(x - 0.1, y + 1.1)]
    const position = { marker: null, areas: [{ color: null, points: square }] }

    expect(await missingWithout(position, `${x}/${y}`)).toEqual([[`${x}/${y}`]])
  })

  it('keeps the page, with every zone on it, when one lies beyond the map file', async () => {
    const far = around(0.01).map(({ lat, lng }) => ({ lat, lng: lng + 0.2 }))
    const position = { marker: MIDDLE, areas: [...TOWN.areas, { color: '#1B5EC2', points: far }] }
    const { store, asked } = await without([])
    await drawPositionMap(position, SIZE, 'fr', store)
    const east = Math.max(...asked.map(tile => Number(tile.split('/')[0])))
    const cut = await without(asked.filter(tile => tile.startsWith(`${east}/`)))
    const map = await drawPositionMap(position, SIZE, 'fr', cut.store)

    expect(map?.areas.map(({ color }) => color)).toEqual(['#C2175B', '#1B5EC2'])
    for (const { path } of map?.areas ?? []) expect(path).toMatch(CLOSED)
    expect(map?.marker).not.toBeNull()
    expect(map?.shapes.motorway).not.toBe('')
  })

  it('has no page when the map file holds nothing of it', async () => {
    expect(await drawPositionMap(TOWN, SIZE, 'fr', storeOf(null))).toBeNull()
  })

  it('has no page, and says so in the logs, when the base map cannot be read or shows nothing', async () => {
    const down = { maxZoom: () => Promise.reject(new Error('bucket down')), tile: async () => null }
    expect(await drawPositionMap(TOWN, SIZE, 'fr', down)).toBeNull()
    // A map file made for another style names its layers otherwise.
    const foreign = storeOf(await tileOf([line('transportation', { class: 'motorway' })]))
    expect(await drawPositionMap(TOWN, SIZE, 'fr', foreign)).toBeNull()
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it('waits eight seconds, no more, for a base map that does not answer', async () => {
    vi.useFakeTimers()
    const done = vi.fn()
    const silent = { maxZoom: async () => 15, tile: () => new Promise<never>(() => {}) }
    void drawPositionMap(TOWN, SIZE, 'fr', silent).then(done)

    await vi.advanceTimersByTimeAsync(7900)
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(done).toHaveBeenCalledWith(null)
  })
})
