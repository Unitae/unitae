import { describe, expect, it } from 'vitest'
import { closeZone, zoneContains, zoneProblem, zonesOverlap } from './territory-zone'

// Metres east and north of a point of Lyon, so that the shapes read as sizes on the ground.
const at = (east: number, north: number) => ({ lat: 45.76 + north / 111_320, lng: 4.84 + east / 77_660 })
const shape = (...points: [number, number][]) => points.map(([east, north]) => at(east, north))
const rectangle = (west: number, south: number, east: number, north: number) =>
  shape([west, south], [east, south], [east, north], [west, north])

const square = rectangle(0, 0, 100, 100)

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
    const circle = Array.from({ length: 501 }, (_, i) => {
      const angle = (i / 501) * 2 * Math.PI
      return at(500 * Math.cos(angle), 500 * Math.sin(angle))
    })
    expect(zoneProblem(circle)).toBe('too-many-points')
  })

  it('refuses a shape that crosses itself', () => {
    expect(zoneProblem(shape([0, 0], [100, 100], [100, 0], [0, 100]))).toBe('crosses-itself')
  })

  it('refuses a shape that comes back on its own side', () => {
    expect(zoneProblem(shape([0, 0], [100, 0], [50, 0], [50, 80]))).toBe('crosses-itself')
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

  it('keeps two distant zones apart', () => {
    expect(zonesOverlap(square, rectangle(1000, 1000, 1100, 1100))).toBe(false)
  })
})
