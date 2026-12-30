import { describe, expect, it } from 'vitest'
import { firstPlace, type Place, placeNames, reachOf, territoryPosition, thinned } from './position-map'
import type { PagePoint } from './print-map'

const HERE = { lat: 45.7, lng: 4.8 }
const TRIANGLE = [HERE, { lat: 45.8, lng: 4.8 }, { lat: 45.8, lng: 4.9 }]
const ZONE = { id: 1, name: 'Nord', color: '#C2175B', paths: TRIANGLE }
const SIZE = { width: 270, height: 380 }

describe('territoryPosition', () => {
  it('shows the zones in their colours, and the boundary only without them', () => {
    expect(territoryPosition(HERE, [ZONE], TRIANGLE)).toEqual({
      marker: HERE,
      areas: [{ color: '#C2175B', points: TRIANGLE }],
    })
    expect(territoryPosition(HERE, [], TRIANGLE)?.areas).toEqual([{ color: null, points: TRIANGLE }])
  })

  it('has something to show with a place or an area alone, and nothing without either', () => {
    expect(territoryPosition(HERE, [], null)).toEqual({ marker: HERE, areas: [] })
    expect(territoryPosition(null, [], TRIANGLE)).toMatchObject({ marker: null })
    expect(territoryPosition(null, [], null)).toBeNull()
    // Two points are no boundary.
    expect(territoryPosition(null, [], TRIANGLE.slice(1))).toBeNull()
  })
})

describe('firstPlace', () => {
  const at = (...places: [number | null, number | null][]) =>
    ({ buildings: places.map(([latitude, longitude]) => ({ latitude, longitude })) }) as Parameters<
      typeof firstPlace
    >[0][number]

  it('is at the first address that is placed', () => {
    expect(firstPlace([at([45.7, 4.8]), at([1, 2])])).toEqual(HERE)
    expect(firstPlace([at([null, null], [45.7, 4.8])])).toEqual(HERE)
    expect(firstPlace([at([45.7, null]), at(), at([45.7, 4.8])])).toEqual(HERE)
    expect(firstPlace([at([0, 0])])).toEqual({ lat: 0, lng: 0 })
    expect(firstPlace([at([45.7, null])])).toBeNull()
    expect(firstPlace([])).toBeNull()
  })
})

describe('thinned', () => {
  it('drops what is too small to see, but not a thin line', () => {
    expect(
      thinned([
        [10, 10],
        [10.5, 10.5],
        [10, 11],
      ]),
    ).toBeNull()
    expect(
      thinned([
        [10, 10],
        [10, 40],
      ]),
    ).toHaveLength(2)
  })

  it('leaves out the points that touch, never the ends', () => {
    const line: PagePoint[] = [
      [0, 0],
      [0.1, 0],
      [0.2, 0],
      [5, 0],
      [9.9, 0],
      [10, 0],
    ]
    expect(thinned(line)).toEqual([
      [0, 0],
      [5, 0],
      [9.9, 0],
      [10, 0],
    ])
  })
})

describe('reachOf', () => {
  it('tells a region, a town and a district apart', () => {
    expect([8, 11, 12, 13, 14, 15].map(reachOf)).toEqual(['region', 'region', 'town', 'town', 'district', 'district'])
  })
})

describe('placeNames', () => {
  const place = (name: string, at: PagePoint, rest: Partial<Place> = {}): Place => ({
    name,
    at,
    rank: 'town',
    population: 5,
    ...rest,
  })
  const written = (places: Place[], marker: PagePoint | null = null) =>
    placeNames(places, SIZE, marker).map(({ name }) => name)

  it('keeps the most important of two names that touch', () => {
    const [district, small, large, city] = [
      place('Gerland', [100, 100], { rank: 'district', population: 12 }),
      place('Bron', [102, 101]),
      place('Vénissieux', [101, 102], { population: 6 }),
      place('Lyon', [100, 101], { rank: 'city', population: 7 }),
    ]
    expect(written([district, small, large, city])).toEqual(['Lyon'])
    expect(written([district, small, large])).toEqual(['Vénissieux'])
    expect(written([district, small])).toEqual(['Bron'])
    expect(written([small, place('Mions', [102, 140])])).toEqual(['Bron', 'Mions'])
  })

  it('writes a name once, whole, clear of the marker and of the credits', () => {
    expect(written([place('La Saulaie', [100, 100]), place('La Saulaie', [100, 200])])).toHaveLength(1)
    expect(written([place('Villeurbanne', [10, 100]), place('Écully', [100, 2]), place('Oullins', [265, 90])])).toEqual(
      [],
    )
    expect(written([place('Gerland', [100, 90])], [100, 100])).toEqual([])
    expect(written([place('Gerland', [100, 115])], [100, 100])).toEqual(['Gerland'])
    expect(written([place('Feyzin', [220, 372])])).toEqual([])
    expect(written([place('Feyzin', [60, 372])])).toEqual(['Feyzin'])
  })

  it('stops before the page is full of names', () => {
    const many = Array.from({ length: 40 }, (_, i) => place(`V${i}`, [30 + (i % 5) * 40, 20 + Math.floor(i / 5) * 30]))
    expect(written(many)).toHaveLength(16)
  })
})
