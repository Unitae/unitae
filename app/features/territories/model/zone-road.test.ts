import { describe, expect, it } from 'vitest'

import { edgeAlong, sideAt, sideOf, withSide } from './zone-road'
import type { NeighbourZone } from './zoning.type'

const p = (lat: number, lng: number) => ({ lat, lng })
const [A, B, C, D] = [p(45, 4), p(45, 4.01), p(45.01, 4.01), p(45.01, 4)]
const SQUARE = [A, B, C, D]

describe('withSide', () => {
  it('puts the points of a road in place of a side', () => {
    const road = [p(45.0001, 4), p(45.0002, 4.005), p(45.0001, 4.01)]
    expect(withSide(SQUARE, 0, road)).toEqual([...road, C, D])
  })

  it('does so for the side back to the first corner', () => {
    const [start, middle, end] = [p(45.01, 4.0001), p(45.005, 4.0002), p(45, 4.0001)]
    expect(sideOf(SQUARE, 3)).toEqual([D, A])
    expect(withSide(SQUARE, 3, [start, middle, end])).toEqual([end, B, C, start, middle])
  })
})

describe('edgeAlong', () => {
  const road = [p(45.0001, 4), p(45.0002, 4.005), p(45.0001, 4.01)]
  const neighbour = (zone: NeighbourZone['zone']) => [{ id: 1, number: 'D001', zone }]

  it('moves the corners onto the road', () => {
    expect(edgeAlong([A, B], road, [])).toEqual(road)
  })

  it('leaves a corner stuck to a neighbour where it is', () => {
    expect(edgeAlong([A, B], road, neighbour([A, p(44.9, 4), p(44.9, 3.9)]))).toEqual([A, ...road])
    expect(edgeAlong([A, B], road, neighbour([B, p(44.9, 4.02), p(44.9, 4.01)]))).toEqual([...road, B])
  })

  it('has no point twice when that corner is already on the road', () => {
    expect(edgeAlong([road[0], road[2]], road, neighbour([road[0], road[2], p(44.9, 4)]))).toEqual(road)
  })
})

describe('sideAt', () => {
  const corners = [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
    { x: 200, y: 200 },
    { x: 0, y: 200 },
  ]
  it.each([
    ['a side', { x: 50, y: 5 }, 0],
    ['the side back to the first corner', { x: -5, y: 50 }, 3],
    ['the small point that adds a corner', { x: 100, y: 3 }, null],
    ['the middle of the zone', { x: 100, y: 100 }, null],
  ])('finds %s', (_what, at, side) => {
    expect(sideAt(corners, at, 12)).toBe(side)
  })
})

describe('corners and sides close to each other', () => {
  const road = [p(45.0001, 4), p(45.0002, 4.005), p(45.0001, 4.01)]
  const n = (c: { lat: number; lng: number }) => [{ id: 1, number: 'D001', zone: [c, p(44.9, 4), p(44.9, 3.9)] }]
  it('makes one point of a stuck corner and the end of the road beside it', () => {
    const near = p(45.0001015, 4)
    expect(edgeAlong([near, B], road, n(near))).toEqual([near, road[1], road[2]])
  })
  it('moves a corner that is only near a neighbour', () => {
    expect(edgeAlong([A, B], road, n(p(44.99997, 4)))).toEqual(road)
  })
  it.each([
    [{ x: 30, y: 4 }, 0],
    [{ x: 30, y: 8 }, 1],
  ])('picks the nearest of two sides within reach', (at, side) => {
    expect(
      sideAt(
        [
          { x: 200, y: 0 },
          { x: 0, y: 0 },
          { x: 200, y: 80 },
        ],
        at,
        12,
      ),
    ).toBe(side)
  })
})
