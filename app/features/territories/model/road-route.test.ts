import { describe, expect, it } from 'vitest'

import { followRoads, metresBetween, type RoadSegment } from './road-route'
import { METRES_PER_DEGREE, type ZonePoint, zoneProblem, zonesOverlap } from './territory-zone'

const LAT = 45.76
const LNG = 4.83
const PER_LNG = METRES_PER_DEGREE * Math.cos((LAT * Math.PI) / 180)
/** A place so many metres east and north of a corner of the town. */
const at = (east: number, north: number): ZonePoint => ({
  lat: LAT + north / METRES_PER_DEGREE,
  lng: LNG + east / PER_LNG,
})
const road = (points: [number, number][], minor = false): RoadSegment[] =>
  points.slice(1).map((to, i) => ({ from: at(...points[i]), to: at(...to), minor }))
const metres = (path: ZonePoint[] | null) =>
  path?.map(({ lat, lng }) => [Math.round((lng - LNG) * PER_LNG), Math.round((lat - LAT) * METRES_PER_DEGREE)])

const BEND: [number, number][] = [
  [0, 0],
  [60, 20],
  [100, 60],
  [120, 120],
]

describe('followRoads', () => {
  it('follows a bend, its ends moved onto the road', () => {
    expect(metres(followRoads(road(BEND), at(-5, 3), at(128, 124)))).toEqual(BEND)
  })

  it('drops the points a straight street does not need', () => {
    const street = road([
      [0, 0],
      [50, 0.1],
      [100, 0],
      [200, 0],
    ])
    expect(metres(followRoads(street, at(0, 5), at(200, 5)))).toEqual([
      [0, 0],
      [200, 0],
    ])
  })

  it('turns at a crossing the base map has no point for', () => {
    const cross = [
      ...road([
        [0, 0],
        [200, 0],
      ]),
      ...road([
        [100, -100],
        [100, 100],
      ]),
    ]
    expect(metres(followRoads(cross, at(0, 0), at(100, 100)))).toEqual([
      [0, 0],
      [100, 0],
      [100, 100],
    ])
  })

  it('joins a street that ends along another, a rounding away', () => {
    const tee = [
      ...road([
        [0, 0],
        [200, 0],
      ]),
      ...road([
        [100, 0.4],
        [100, 100],
      ]),
    ]
    expect(metres(followRoads(tee, at(0, 0), at(100, 100)))).toHaveLength(3)
  })

  it('takes the street rather than the pavement beside the point', () => {
    const street: [number, number][] = [
      [0, 0],
      [200, 0],
    ]
    const pavement: [number, number][] = [
      [0, 6],
      [200, 6],
    ]
    expect(metres(followRoads([...road(street), ...road(pavement, true)], at(0, 7), at(200, 7)))).toEqual(street)
  })

  it('takes a footpath when the streets go much further round', () => {
    const round = road([
      [0, 0],
      [0, 100],
      [100, 100],
      [100, 0],
    ])
    const footpath = road(
      [
        [0, 0],
        [100, 0],
      ],
      true,
    )
    expect(metres(followRoads([...round, ...footpath], at(0, 0), at(100, 0)))).toHaveLength(2)
  })

  it.each([
    ['no road is near a point', road(BEND), at(0, 0), at(200, 200)],
    [
      'the roads do not meet',
      [
        ...road([
          [0, 0],
          [40, 0],
        ]),
        ...road([
          [160, 0],
          [200, 0],
        ]),
      ],
      at(0, 0),
      at(200, 0),
    ],
    [
      'the way goes round the block',
      road([
        [0, 0],
        [0, 150],
        [100, 150],
        [100, 0],
      ]),
      at(0, 0),
      at(100, 0),
    ],
    ['both points are the same place of the road', road(BEND), at(0, 0), at(0, 0)],
    ['there is no road at all', [], at(0, 0), at(100, 0)],
  ])('finds nothing when %s', (_why, roads, from, to) => {
    expect(followRoads(roads, from, to)).toBeNull()
  })

  it('lets two zones share a winding street drawn from different corners', () => {
    const winding = Array.from({ length: 61 }, (_, i): [number, number] => [i * 10, 30 * Math.sin(i / 5)])
    const streets = road(winding)
    const north = followRoads(streets, at(0, 0), at(600, -16)) ?? []
    const south = followRoads(streets, at(73, 30), at(510, -20)) ?? []
    expect(north.length).toBeGreaterThan(10)
    const above = [...north, at(600, 300), at(0, 300)]
    const below = [...south, at(510, -300), at(73, -300)]
    expect(zoneProblem(above)).toBeNull()
    expect(zoneProblem(below)).toBeNull()
    expect(zonesOverlap(above, below)).toBe(false)
  })
})

describe('metresBetween', () => {
  it('measures in metres whichever way', () => {
    expect(metresBetween(at(0, 0), at(300, 400))).toBeCloseTo(500, 0)
  })
})

describe('followRoads, at its limits', () => {
  const block = (h: number) =>
    road([
      [0, 0],
      [0, h],
      [100, h],
      [100, 0],
    ])
  it('refuses a way more than three times the straight line', () => {
    expect(followRoads(block(95), at(0, 0), at(100, 0))).not.toBeNull()
    expect(followRoads(block(105), at(0, 0), at(100, 0))).toBeNull()
  })
  it('looks for a road up to 30 m away', () => {
    const street = road([
      [0, 0],
      [200, 0],
    ])
    expect(followRoads(street, at(0, 28), at(200, 28))).not.toBeNull()
    expect(followRoads(street, at(0, 32), at(200, 0))).toBeNull()
  })
  it.each([
    [45, 2],
    [20, 4],
  ])('weighs a footpath against streets that go %d m round', (h, points) => {
    const path = road(
      [
        [0, 0],
        [100, 0],
      ],
      true,
    )
    expect(metres(followRoads([...block(h), ...path], at(0, 0), at(100, 0)))).toHaveLength(points)
  })
  it('keeps to the nearest street, not a straighter one behind', () => {
    const near: [number, number][] = [
      [0, 0],
      [100, 10],
      [200, 0],
    ]
    expect(
      metres(
        followRoads(
          [
            ...road(near),
            ...road([
              [0, -20],
              [200, -20],
            ]),
          ],
          at(0, 1),
          at(200, 1),
        ),
      ),
    ).toEqual(near)
  })
  it('joins a side street drawn towards the other', () => {
    const tee = [
      ...road([
        [0, 0],
        [200, 0],
      ]),
      ...road([
        [100, 100],
        [100, 0.4],
      ]),
    ]
    expect(metres(followRoads(tee, at(0, 0), at(100, 100)))).toHaveLength(3)
  })
  it('does not join a street that stops 3 m short', () => {
    const tee = [
      ...road([
        [0, 0],
        [200, 0],
      ]),
      ...road([
        [100, 3],
        [100, 100],
      ]),
    ]
    expect(followRoads(tee, at(0, 0), at(100, 100))).toBeNull()
  })
  it('cuts a street at several crossings, whatever their order', () => {
    const town = [
      road([
        [200, 0],
        [0, 0],
      ]),
      road([
        [150, -80],
        [150, 80],
      ]),
      road([
        [50, -80],
        [50, 80],
      ]),
    ].flat()
    expect(metres(followRoads(town, at(0, 0), at(50, 80)))).toEqual([
      [0, 0],
      [50, 0],
      [50, 80],
    ])
  })
  it('is as short one way as the other', () => {
    const place = (i: number, j: number): [number, number] => [
      i * 60 + 25 * Math.sin(i * 7 + j * 13),
      j * 60 + 25 * Math.sin(i * 11 + j * 5),
    ]
    const rows = Array.from({ length: 7 }, (_, i) => Array.from({ length: 7 }, (_, j) => place(i, j)))
    const town = [...rows, ...rows.map((_, j) => rows.map(row => row[j]))].flatMap(points => road(points))
    const length = (path: ZonePoint[] | null) =>
      (path ?? []).slice(1).reduce((sum, point, i) => sum + metresBetween((path ?? [])[i], point), 0)
    for (const [a, b] of [
      [rows[0][0], rows[6][6]],
      [rows[0][6], rows[6][0]],
      [rows[0][3], rows[6][3]],
    ]) {
      const there = length(followRoads(town, at(...a), at(...b)))
      expect(there).toBeGreaterThan(300)
      expect(length(followRoads(town, at(...b), at(...a)))).toBeCloseTo(there, 0)
    }
  })
  it('takes the shortest of many ways', () => {
    const xs = [0, 90, 130, 260, 300]
    const grid = [
      ...xs.map(x =>
        road([
          [x, 0],
          [x, 300],
        ]),
      ),
      ...xs.map(y =>
        road([
          [0, y],
          [300, y],
        ]),
      ),
    ].flat()
    const diagonal = road([
      [0, 0],
      [90, 130],
      [130, 260],
      [300, 300],
    ])
    expect(metres(followRoads([...grid, ...diagonal], at(0, 0), at(300, 300)))).toEqual([
      [0, 0],
      [90, 130],
      [130, 260],
      [300, 300],
    ])
  })
})
