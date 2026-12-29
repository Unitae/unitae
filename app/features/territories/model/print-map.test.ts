import { describe, expect, it } from 'vitest'
import { type PagePoint, pathOf, placeLabels, printFrame, zoneOnPage } from './print-map'

const SIZE = { width: 250, height: 340 }
const square = (half: number, lat = 45.77, lng = 4.83) => [
  { lat: lat - half, lng: lng - half },
  { lat: lat - half, lng: lng + half },
  { lat: lat + half, lng: lng + half },
  { lat: lat + half, lng: lng - half },
]
const street = (name: string, lines: PagePoint[][], major = false) => ({ name, major, lines })

describe('printFrame', () => {
  it('centres the zone, whole, with its surroundings', () => {
    const corners = zoneOnPage(printFrame(square(0.002), SIZE, 15), square(0.002))
    const xs = corners.map(([x]) => x)
    const ys = corners.map(([, y]) => y)

    expect(Math.min(...xs)).toBeGreaterThan(10)
    expect(Math.min(...ys)).toBeGreaterThan(10)
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(SIZE.width / 2)
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(SIZE.height / 2)
    // North is up.
    expect(corners[0][1]).toBeGreaterThan(corners[2][1])
  })

  it('never asks for a deeper tile than the base map holds, nor for many tiles', () => {
    for (const half of [0.000001, 0.0001, 0.002, 0.05, 1, 40]) {
      const frame = printFrame(square(half), SIZE, 15)
      expect(frame.zoom).toBeLessThanOrEqual(15)
      expect(frame.tiles.length).toBeGreaterThan(0)
      expect(frame.tiles.length).toBeLessThanOrEqual(24)
    }
    expect(printFrame(square(0.002), SIZE, 12).zoom).toBe(12)
  })

  it('takes tiles that name the small streets for a wide zone, unless the base map or their number forbids it', () => {
    // Some two and three kilometres wide, then a whole region.
    expect(printFrame(square(0.014), SIZE, 15).zoom).toBe(14)
    expect(printFrame(square(0.018), SIZE, 15).zoom).toBe(14)
    expect(printFrame(square(0.018), SIZE, 13).zoom).toBe(13)
    expect(printFrame(square(0.5), SIZE, 15).zoom).toBeLessThan(10)
  })

  it('does not blow a tiny zone up to the whole card', () => {
    const xs = zoneOnPage(printFrame(square(0.0001), SIZE, 15), square(0.0001)).map(([x]) => x)

    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(SIZE.width / 2)
  })

  it('leaves the buildings out of a wide map', () => {
    expect(printFrame(square(0.001), SIZE, 15).showsBuildings).toBe(true)
    expect(printFrame(square(0.02), SIZE, 15).showsBuildings).toBe(false)
  })
})

describe('printFrame, for its tiles', () => {
  it('covers the whole paper, and tells the tiles around the zone from those of the margin', () => {
    const zone = square(0.004)
    const { tiles, zoom, toPage } = printFrame(zone, SIZE, 15)
    const side = 2 ** zoom
    const corners = tiles.flatMap(({ at: [x, y] }) => [
      toPage(x / side, y / side),
      toPage((x + 1) / side, (y + 1) / side),
    ])
    const xs = corners.map(([x]) => x)
    const ys = corners.map(([, y]) => y)

    expect(Math.min(...xs)).toBeLessThanOrEqual(0)
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(SIZE.width)
    expect(Math.min(...ys)).toBeLessThanOrEqual(0)
    expect(Math.max(...ys)).toBeGreaterThanOrEqual(SIZE.height)

    // Just east of the edge between two tiles: the western one only shows in the margin.
    const edge = (16824 / 2 ** 15) * 360 - 180
    const beside = printFrame(square(0.002, 45.77, edge + 0.0021), SIZE, 15)
    expect(new Set(beside.tiles.map(tile => `${tile.at[0]} ${tile.underZone}`))).toEqual(
      new Set(['16823 false', '16824 true']),
    )
  })

  it('keeps a tall and narrow zone on the paper', () => {
    const tall = [
      { lat: 45.76, lng: 4.83 },
      { lat: 45.76, lng: 4.831 },
      { lat: 45.78, lng: 4.831 },
    ]
    for (const [, y] of zoneOnPage(printFrame(tall, SIZE, 15), tall)) {
      expect(y).toBeGreaterThan(0)
      expect(y).toBeLessThan(SIZE.height)
    }
  })
})

describe('pathOf', () => {
  it('closes the shapes and leaves the streets open', () => {
    const line: PagePoint[] = [
      [0, 0],
      [10, 5],
    ]
    expect(pathOf([line], SIZE, { closed: false })).toBe('M0.0 0.0L10.0 5.0')
    expect(pathOf([line], SIZE, { closed: true })).toBe('M0.0 0.0L10.0 5.0Z')
  })

  it('leaves out what lies off the paper, but keeps a park that surrounds it', () => {
    const off: PagePoint[] = [
      [-90, 10],
      [-40, 20],
    ]
    const around: PagePoint[] = [
      [-900, -900],
      [900, -900],
      [900, 900],
      [-900, 900],
    ]
    expect(pathOf([off], SIZE, { closed: false })).toBe('')
    expect(pathOf([around], SIZE, { closed: true })).not.toBe('')
  })
})

describe('placeLabels', () => {
  it('writes a street once, on its longest straight stretch', () => {
    const labels = placeLabels(
      [
        street('Rue A', [
          [
            [20, 40],
            [60, 40],
          ],
          [
            [20, 200],
            [220, 200],
          ],
        ]),
      ],
      SIZE,
    )

    expect(labels).toEqual([{ name: 'Rue A', x: 120, y: 200, angle: 0 }])
  })

  it('never writes upside down, whichever way the street was drawn', () => {
    const back: PagePoint[] = [
      [220, 200],
      [20, 200],
    ]
    const down: PagePoint[] = [
      [125, 60],
      [120, 260],
    ]
    // The other way round a steep street leans.
    const up: PagePoint[] = [
      [125, 260],
      [120, 60],
    ]
    for (const line of [back, down, [...down].reverse(), up, [...up].reverse()]) {
      const [label] = placeLabels([street('Rue A', [line])], SIZE)
      expect(Math.abs(label.angle)).toBeLessThanOrEqual(90)
    }
  })

  it('leaves out a name longer than its street, or that would leave the paper', () => {
    const short: PagePoint[] = [
      [100, 100],
      [110, 100],
    ]
    const edge: PagePoint[] = [
      [100, 2],
      [200, 2],
    ]
    const onCredits: PagePoint[] = [
      [100, 335],
      [200, 335],
    ]
    for (const line of [short, edge, onCredits]) {
      expect(placeLabels([street('Rue Voltaire', [line])], SIZE)).toEqual([])
    }
  })

  it('gives the room to the main street when two names would touch', () => {
    const at = (y: number): PagePoint[] => [
      [20, y],
      [220, y],
    ]
    const labels = placeLabels(
      [street('Rue A', [at(100)]), street('Boulevard B', [at(103)], true), street('Rue C', [at(150)])],
      SIZE,
    )

    expect(labels.map(label => label.name)).toEqual(['Boulevard B', 'Rue C'])
  })

  const labelsOf = (name: string, ...line: PagePoint[]) => placeLabels([street(name, [line])], SIZE)

  it('follows the street', () => {
    expect(labelsOf('Rue A', [60, 100], [160, 200])[0].angle).toBeCloseTo(45)
  })

  it('keeps a steep name off the top, and any name off the sides', () => {
    expect(labelsOf('Rue Henri Gorjus', [100, 0], [100, 50])).toEqual([])
    expect(labelsOf('Rue Henri Gorjus', [0, 100], [50, 100])).toEqual([])
  })

  it('writes along a gentle bend, never across a corner', () => {
    expect(labelsOf('Rue Henri Gorjus', [60, 100], [90, 100], [120, 103])).toHaveLength(1)
    expect(labelsOf('Rue Henri Gorjus', [60, 100], [90, 100], [90, 130])).toEqual([])
  })

  it('keeps a name on its street when a long one turns little by little', () => {
    const name = 'Avenue Jean Jaurès'
    const elbow: PagePoint[] = [
      [15, 150],
      [125, 150],
      [232.6, 172.9],
    ]
    // Twelve degrees in all, a little at each point.
    const arc = Array.from({ length: 24 }, (_, i): PagePoint => [10 + i * 10, 150 + (i * 10) ** 2 / 2200])
    for (const line of [elbow, arc]) {
      const [label] = labelsOf(name, ...line)
      const gaps = line.slice(1).map(([toX, toY], i) => {
        const [x, y] = line[i]
        const share = Math.min(1, Math.max(0, (label.x - x) / (toX - x)))
        return Math.hypot(label.x - x - (toX - x) * share, label.y - y - (toY - y) * share)
      })
      expect(Math.min(...gaps)).toBeLessThanOrEqual(2.6)
    }
  })

  it('is not held up by a street of thousands of points', () => {
    const endless = Array.from({ length: 20_000 }, (_, i): PagePoint => [10 + (i * 230) / 20_000, 100])
    const start = performance.now()
    labelsOf('Rue A', ...endless)
    // A fraction of a second in practice, with room for a busy machine.
    expect(performance.now() - start).toBeLessThan(4000)
  })

  it('centres a name on what shows of a street that leaves the paper', () => {
    expect(labelsOf('Rue Longue', [-600, 100], [240, 100])).toEqual([{ name: 'Rue Longue', x: 120, y: 100, angle: 0 }])
    expect(labelsOf('Rue Longue', [100, -600], [100, 200])[0]).toMatchObject({ x: 100, y: 100 })
    // Out by the side and back lower down: no name across the blocks in between.
    const back = labelsOf('Rue Longue', [240, 100], [300, 100], [300, 300], [10, 300])
    expect(back).toEqual([{ name: 'Rue Longue', x: 130, y: 300, angle: 0 }])
  })

  it('writes nothing for a place that is no number', () => {
    expect(labelsOf('Rue A', [Number.NaN, 100], [200, 100])).toEqual([])
    expect(labelsOf('Rue A', [Number.NaN, Number.NaN], [Number.NaN, Number.NaN])).toEqual([])
  })
})
