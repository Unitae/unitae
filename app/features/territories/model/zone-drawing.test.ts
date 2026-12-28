import { describe, expect, it } from 'vitest'
import type { EditorEntrance } from './editor-entrance.type'
import { zoneContains, zoneProblem, zonesOverlap } from './territory-zone'
import { previewDraft, snapToNeighbours, withoutCorner, zoneAround, zonesTouched } from './zone-drawing'

// Metres east and north of a point of Lyon.
const at = (east: number, north: number) => ({ lat: 45.76 + north / 111_320, lng: 4.84 + east / 77_660 })
const square = (west: number, south: number, size = 100) => [
  at(west, south),
  at(west + size, south),
  at(west + size, south + size),
  at(west, south + size),
]
const east = { id: 7, number: 'T07', zone: square(100, 0) }

describe('zoneAround', () => {
  it.each([
    ['one entrance', [at(0, 0)]],
    ['two entrances', [at(0, 0), at(80, 5)]],
    ['entrances in a line', [at(0, 0), at(50, 0), at(100, 0)]],
    ['entrances around a block', [at(0, 0), at(90, 10), at(80, 120), at(10, 100), at(40, 40)]],
  ])('is a valid zone that holds %s, about 20 metres away', (_, points) => {
    const zone = zoneAround(points)
    if (zone == null) throw new Error('no zone')
    expect(zoneProblem(zone)).toBeNull()
    expect(points.every(point => zoneContains(zone, point))).toBe(true)
    expect(zoneContains(zone, at(-19, 0))).toBe(true)
    expect(zoneContains(zone, at(-22, 0))).toBe(false)
  })

  it('proposes nothing without a placed entrance', () => {
    expect(zoneAround([])).toBeNull()
  })
})

describe('zonesTouched', () => {
  it('names the neighbours whose ground is taken, not those beside', () => {
    expect(zonesTouched(square(0, 0), [east])).toEqual([])
    expect(zonesTouched(square(50, 0), [east])).toEqual([east])
  })
})

describe('snapToNeighbours', () => {
  it('goes to a corner in reach, before a nearer side', () => {
    expect(snapToNeighbours(at(99, 6), [east], 10)).toEqual(at(100, 0))
  })

  it('goes to the side in reach, where two zones then share it without overlapping', () => {
    const point = snapToNeighbours(at(95, 50), [east], 10)
    if (point == null) throw new Error('not snapped')
    expect(point.lng).toBeCloseTo(at(100, 50).lng, 9)
    expect(point.lat).toBeCloseTo(at(100, 50).lat, 9)
    expect(zonesOverlap([at(0, 0), point, at(0, 100)], east.zone)).toBe(false)
  })

  it('reaches the side that closes the neighbour’s zone', () => {
    expect(snapToNeighbours(at(97, 50), [east], 5)).not.toBeNull()
  })

  it('leaves a point out of reach, or alone, where it is', () => {
    expect(snapToNeighbours(at(80, 50), [east], 10)).toBeNull()
    expect(snapToNeighbours(at(80, 50), [], 10)).toBeNull()
  })
})

describe('withoutCorner', () => {
  it('takes a corner away, down to three', () => {
    const zone = square(0, 0)
    const triangle = withoutCorner(zone, 1)
    expect(triangle).toEqual([zone[0], zone[2], zone[3]])
    expect(withoutCorner(triangle, 0)).toEqual(triangle)
  })
})

describe('previewDraft', () => {
  it('turns what enters, what is taken and what leaves into the editor’s changes', () => {
    const entrance = (id: number) => ({ id }) as EditorEntrance
    const from = { id: 22, number: 'T22', drawn: false }

    const draft = previewDraft({
      entrances: [entrance(1), entrance(2), entrance(3)],
      entering: [
        { id: 2, from: [] },
        { id: 3, from: [from] },
      ],
      leaving: [{ entrance: entrance(4), to: null }],
    })

    expect([...draft.entries()]).toEqual([
      [2, { kind: 'add', entrance: entrance(2) }],
      [3, { kind: 'take', entrance: entrance(3), from }],
      [4, { kind: 'remove', entrance: entrance(4) }],
    ])
  })
})
