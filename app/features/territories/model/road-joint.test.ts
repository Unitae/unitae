import { describe, expect, it } from 'vitest'

import { trimJoint } from './road-joint'
import { planAround } from './road-plan'
import { zoneProblem } from './territory-zone'
import { edgeAlong, joinRoad, withRoad, withSide } from './zone-road'

const { place, project } = planAround({ lat: 45.76, lng: 4.83 })
type Metres = [number, number][]
const line = (points: Metres) => points.map(place)
const metres = (points: ReturnType<typeof line>) => points.map(point => project(point).map(value => Math.round(value)))
const trimmed = (points: Metres, corner: number) => metres(trimJoint(line(points), corner))

describe('trimJoint', () => {
  it('cuts what two roads overshoot at their junction', () => {
    // Along one street, 10 m past the crossing, then back to it and up the other.
    const points: Metres = [
      [0, 0],
      [110, 0],
      [100, 0.3],
      [100, 200],
    ]
    expect(trimmed(points, 1)).toEqual([
      [0, 0],
      [100, 0],
      [100, 200],
    ])
  })

  it('joins them where they cross', () => {
    const points: Metres = [
      [0, 0],
      [100, 0],
      [110, 0],
      [110, -10],
      [95, -10],
      [95, 200],
    ]
    expect(trimmed(points, 3)).toEqual([
      [0, 0],
      [95, 0],
      [95, 200],
    ])
  })

  it.each<[string, Metres, number]>([
    [
      'a plain corner',
      [
        [0, 0],
        [100, 0],
        [100, 100],
      ],
      1,
    ],
    [
      'a sharp one',
      [
        [0, 0],
        [100, 0],
        [10, 15],
      ],
      1,
    ],
    [
      'a crossing far from the corner, which the person should see',
      [
        [0, 0],
        [200, 0],
        [200, 100],
        [100, 100],
        [100, -100],
      ],
      2,
    ],
  ])('leaves %s', (_what, points, corner) => {
    expect(trimmed(points, corner)).toEqual(points)
  })

  it('does so whichever way the line was drawn', () => {
    expect(
      trimmed(
        [
          [100, 200],
          [100, 0.3],
          [110, 0],
          [0, 0],
        ],
        2,
      ),
    ).toEqual([
      [100, 200],
      [100, 0],
      [0, 0],
    ])
  })

  it('leaves no spike where the two run together for long', () => {
    expect(
      trimmed(
        [
          [-100, -100],
          [0, 0],
          [20, 0],
          [70, 0],
          [20, 0],
          [0, 0],
          [-100, 100],
        ],
        3,
      ),
    ).toEqual([
      [-100, -100],
      [0, 0],
      [-100, 100],
    ])
  })

  it.each([
    [0.8, 3],
    [3, 4],
  ])('takes two lines %d m apart for one road, or not', (gap, count) => {
    expect(
      trimmed(
        [
          [0, 0],
          [110, 0],
          [100, gap],
          [100, 200],
        ],
        1,
      ),
    ).toHaveLength(count)
  })

  it.each([
    [50, 3],
    [70, 5],
  ])('looks for an overshoot of up to 60 m: %d m', (over, count) => {
    expect(
      trimmed(
        [
          [0, 0],
          [100 + over, 0],
          [100 + over, -5],
          [100, -5],
          [100, 200],
        ],
        1,
      ),
    ).toHaveLength(count)
  })
})

describe('withRoad', () => {
  it('makes a zone of four streets followed one after the other, each past its junctions', () => {
    let zone = line([
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ])
    const streets: Metres[] = [
      [
        [-8, 0],
        [50, 5],
        [108, 0],
      ],
      [
        [100, -8],
        [95, 50],
        [100, 108],
      ],
      [
        [108, 100],
        [50, 95],
        [-8, 100],
      ],
      [
        [0, 108],
        [5, 50],
        [0, -8],
      ],
    ]
    for (const street of streets) {
      const road = line(street)
      const [x, y] = street[1]
      // The side this street runs along: the nearest to its middle.
      const side = zone
        .map((from, i) => {
          const [a, b] = [project(from), project(zone[(i + 1) % zone.length])]
          return { i, away: Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y) }
        })
        .sort((a, b) => a.away - b.away)[0].i
      zone = withRoad(zone, side, road)
      expect(zoneProblem(zone)).toBeNull()
    }
    expect(zone).toHaveLength(8)
  })

  it('trims the end of a road too', () => {
    const zone = line([
      [0, 0],
      [100, -8],
      [100, 100],
      [0, 100],
    ])
    const joined = withRoad(
      zone,
      0,
      line([
        [0, 0],
        [50, 5],
        [108, 0],
        [100, -8],
      ]),
    )
    expect(joined).toHaveLength(5)
    expect(zoneProblem(joined)).toBeNull()
  })

  it('trims a corner stuck to a neighbour whose edge runs past the junction', () => {
    // The neighbour lies along the street, whose junction is at 0; the corner stuck to it is 6 m past.
    const neighbour = {
      id: 1,
      number: 'D002',
      zone: line([
        [-200, 0],
        [200, 0],
        [200, -100],
        [-200, -100],
      ]),
    }
    const zone = line([
      [-150, 0],
      [6, 0],
      [0, 150],
      [-150, 150],
    ])
    const road = edgeAlong(
      [zone[1], zone[2]],
      line([
        [0, 0],
        [0, 150],
      ]),
      [neighbour],
    )
    expect(metres(road)).toEqual([
      [6, 0],
      [0, 0],
      [0, 150],
    ])
    const joined = withRoad(zone, 1, road)
    expect(metres(joined)).toHaveLength(4)
    expect(zoneProblem(joined)).toBeNull()
  })

  it('leaves the zone as it is where nothing overshoots', () => {
    const square = line([
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ])
    const road = line([
      [0, 0],
      [50, 5],
      [100, 0],
    ])
    expect(withRoad(square, 0, road)).toEqual(withSide(square, 0, road))
  })
})

describe('joinRoad', () => {
  it('joins a road to the points laid before it', () => {
    const joined = joinRoad(
      line([
        [0, 0],
        [110, 0],
      ]),
      line([
        [110, 0],
        [100, 0],
        [100, 200],
      ]),
    )
    expect(metres(joined)).toEqual([
      [0, 0],
      [100, 0],
      [100, 200],
    ])
  })
})
