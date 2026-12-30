import { describe, expect, it } from 'vitest'

import { trimJoint } from './road-joint'
import { planAround } from './road-plan'
import { zoneProblem } from './territory-zone'
import { withRoad } from './zone-road'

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
      zone = withRoad(zone, side, road, [])
      expect(zoneProblem(zone)).toBeNull()
    }
    expect(zone).toHaveLength(8)
  })

  it('keeps a corner that belongs to a neighbour', () => {
    const zone = line([
      [0, 0],
      [100, 0],
      [100, 100],
    ])
    const road = line([
      [0, 0],
      [100, 0],
    ])
    const neighbour = {
      id: 1,
      number: 'D002',
      zone: line([
        [100, 0],
        [200, 0],
        [200, -50],
      ]),
    }
    expect(withRoad(zone, 0, road, [neighbour])).toContain(road[1])
  })
})
