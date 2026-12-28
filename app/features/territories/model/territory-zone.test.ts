import { describe, expect, it } from 'vitest'
import { closeZone, distanceToZone, zoneContains, zoneProblem, zonesOverlap } from './territory-zone'

// Metres east and north of a point of Lyon, so that the shapes read as sizes on the ground.
const at = (east: number, north: number) => ({ lat: 45.76 + north / 111_320, lng: 4.84 + east / 77_660 })
const shape = (...points: [number, number][]) => points.map(([east, north]) => at(east, north))
const rectangle = (west: number, south: number, east: number, north: number) =>
  shape([west, south], [east, south], [east, north], [west, north])

/** The same shape, drawn from each of its corners. */
const startingAnywhere = (...corners: [number, number][]) =>
  corners.map((_, start) => shape(...corners.slice(start), ...corners.slice(0, start)))

const square = rectangle(0, 0, 100, 100)

describe('distanceToZone', () => {
  it('is nothing inside or on the edge, else the way to the nearest side', () => {
    expect(distanceToZone(square, at(50, 50))).toBe(0)
    expect(distanceToZone(square, at(100, 50))).toBe(0)
    expect(distanceToZone(square, at(130, 50))).toBeCloseTo(30, 1)
    expect(distanceToZone(square, at(130, 140))).toBeCloseTo(50, 1)
  })
})

describe('closeZone', () => {
  it('repeats the first point at the end', () => {
    expect(closeZone(square)).toEqual([...square, square[0]])
  })

  it('leaves a closed zone as it is', () => {
    expect(closeZone(closeZone(square))).toEqual(closeZone(square))
  })

  it('drops a point put twice in a row', () => {
    const [a, b, c, d] = square
    expect(closeZone([a, a, b, c, c, d, a])).toEqual([a, b, c, d, a])
  })
})

describe('zoneProblem', () => {
  it('accepts a plain shape, open or closed', () => {
    expect(zoneProblem(square)).toBeNull()
    expect(zoneProblem(closeZone(square))).toBeNull()
  })

  it('accepts a shape with a hollow in its side', () => {
    expect(zoneProblem(shape([0, 0], [100, 0], [100, 100], [50, 20], [0, 100]))).toBeNull()
  })

  it('refuses fewer than three different points', () => {
    expect(zoneProblem(shape([0, 0], [100, 0]))).toBe('too-few-points')
    expect(zoneProblem(shape([0, 0], [100, 0], [0, 0]))).toBe('too-few-points')
  })

  it('refuses more points than a person draws', () => {
    const circle = (points: number) =>
      Array.from({ length: points }, (_, i) => {
        const angle = (i / points) * 2 * Math.PI
        return at(500 * Math.cos(angle), 500 * Math.sin(angle))
      })
    expect(zoneProblem(circle(500))).toBeNull()
    expect(zoneProblem(circle(501))).toBe('too-many-points')
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 91, -91])('refuses a point at latitude %s', lat => {
    expect(zoneProblem([...square, { lat, lng: 4.84 }])).toBe('not-on-the-map')
  })

  it.each([Number.NaN, Number.NEGATIVE_INFINITY, 181, -181])('refuses a point at longitude %s', lng => {
    expect(zoneProblem([...square, { lat: 45.77, lng }])).toBe('not-on-the-map')
  })

  it('refuses a shape that crosses itself', () => {
    expect(zoneProblem(shape([0, 0], [100, 100], [100, 0], [0, 100]))).toBe('crosses-itself')
  })

  it('refuses a shape that comes back on its own side, wherever it starts', () => {
    for (const ring of startingAnywhere([0, 0], [100, 30], [50, 15], [50, 80])) {
      expect(zoneProblem(ring)).toBe('crosses-itself')
    }
  })

  it('refuses a shape with a corner on another of its sides, wherever it starts', () => {
    for (const ring of startingAnywhere([100, 100], [140, 140], [140, 100], [30, 100], [170, 190])) {
      expect(zoneProblem(ring)).toBe('crosses-itself')
    }
  })

  it('accepts a shape of a few square metres', () => {
    expect(zoneProblem(rectangle(0, 0, 3, 3))).toBeNull()
  })

  it('refuses a flat shape', () => {
    expect(zoneProblem(shape([0, 0], [50, 0.001], [100, 0]))).toBe('no-area')
  })
})

describe('zoneContains', () => {
  it('tells the inside from the outside', () => {
    expect(zoneContains(square, at(50, 50))).toBe(true)
    expect(zoneContains(square, at(150, 50))).toBe(false)
  })

  it('counts the edge and the corners as inside', () => {
    expect(zoneContains(square, at(100, 40))).toBe(true)
    expect(zoneContains(square, square[2])).toBe(true)
  })

  it('takes a point a few centimetres past the edge, not further', () => {
    expect(zoneContains(square, at(100.04, 40))).toBe(true)
    expect(zoneContains(square, at(100.2, 40))).toBe(false)
  })

  it('leaves the hollow of a shape outside', () => {
    const hollow = shape([0, 0], [100, 0], [100, 100], [50, 20], [0, 100])
    expect(zoneContains(hollow, at(50, 60))).toBe(false)
    expect(zoneContains(hollow, at(10, 60))).toBe(true)
  })
})

describe('zonesOverlap', () => {
  it('sees two zones that share ground', () => {
    expect(zonesOverlap(square, rectangle(80, 80, 200, 200))).toBe(true)
  })

  it('sees two zones that cross with no corner inside the other', () => {
    expect(zonesOverlap(rectangle(0, 40, 100, 60), rectangle(40, 0, 60, 100))).toBe(true)
  })

  it('sees a zone inside another, and the same zone twice', () => {
    expect(zonesOverlap(square, rectangle(40, 40, 60, 60))).toBe(true)
    expect(zonesOverlap(rectangle(40, 40, 60, 60), square)).toBe(true)
    expect(zonesOverlap(square, square)).toBe(true)
  })

  it('lets two zones share a side, whole or in part, and a corner', () => {
    expect(zonesOverlap(square, rectangle(100, 0, 200, 100))).toBe(false)
    expect(zonesOverlap(square, rectangle(100, 30, 200, 300))).toBe(false)
    expect(zonesOverlap(square, rectangle(100, 100, 200, 200))).toBe(false)
  })

  it('ignores a strip under a metre wide, not one of three metres', () => {
    expect(zonesOverlap(square, rectangle(99.2, 0, 200, 100))).toBe(false)
    expect(zonesOverlap(square, rectangle(97, 0, 200, 100))).toBe(true)
  })

  it('lets a zone sit in the hollow of another', () => {
    const hollow = shape([0, 0], [100, 0], [100, 100], [50, 20], [0, 100])
    expect(zonesOverlap(hollow, rectangle(45, 60, 55, 90))).toBe(false)
  })

  it('sees slanted zones whose shared ground lies between two crossings', () => {
    const one = shape([170, 20], [40, 40], [50, 40], [140, 40])
    expect(zonesOverlap(one, shape([80, 70], [180, 50], [80, 130], [50, 30]))).toBe(true)
  })

  it('sees shared ground that is wide only near one end', () => {
    const one = shape([30, 30], [130, 180], [60, 140])
    expect(zonesOverlap(one, shape([70, 80], [200, 120], [30, 70]))).toBe(true)
  })

  it('lets two slanted zones brush', () => {
    const one = shape([40, 130], [200, 70], [170, 90])
    expect(zonesOverlap(one, shape([30, 70], [180, 80], [10, 20]))).toBe(false)
  })

  it('sees a shallow wedge over a straight side', () => {
    const wedge = shape([0, 100], [0, -1.5], [60, 0], [60, 100])
    expect(zonesOverlap(rectangle(-500, -300, 500, 0), wedge)).toBe(true)
  })

  it('sees the same strip whether or not a corner lies halfway up', () => {
    const strip = rectangle(98.6, 0, 200, 100)
    const cornered = shape([98.6, 0], [200, 0], [200, 50], [200, 100], [98.6, 100], [98.6, 50])
    expect(zonesOverlap(square, strip)).toBe(true)
    expect(zonesOverlap(square, cornered)).toBe(true)
  })

  it('keeps two distant zones apart', () => {
    expect(zonesOverlap(square, rectangle(1000, 1000, 1100, 1100))).toBe(false)
  })
})
