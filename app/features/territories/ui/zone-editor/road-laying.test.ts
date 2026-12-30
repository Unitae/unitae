import { TerraDraw, TerraDrawPolygonMode } from 'terra-draw'
import { describe, expect, it } from 'vitest'

import { pointsLaid } from '../card-overlay-draw'
import { createRoadLaying } from './road-laying'

const PIXELS = 1e5
const p = (lng: number, lat: number) => ({ lat, lng })
const ROAD = [p(0.0001, 0), p(0.002, 0.00001), p(0.00205, 0.00003), p(0.0099, 0)]

/** The real terra-draw, on a map that is only a scale. */
function start() {
  const polygon = new TerraDrawPolygonMode({ pointerDistance: 12, showCoordinatePoints: true, editable: true })
  const draw = new TerraDraw({
    adapter: {
      getMapEventElement: () => ({}),
      getCoordinatePrecision: () => 9,
      register: (callbacks: { onReady?: () => void }) => callbacks.onReady?.(),
      unregister: () => undefined,
      render: () => undefined,
      clear: () => undefined,
      setCursor: () => undefined,
      setDoubleClickToZoom: () => undefined,
      getLngLatFromEvent: () => null,
      project: (lng: number, lat: number) => ({ x: lng * PIXELS, y: lat * PIXELS }),
      unproject: (x: number, y: number) => ({ lng: x / PIXELS, lat: y / PIXELS }),
    } as never,
    modes: [polygon],
  })
  draw.start()
  draw.setMode('polygon')
  let closed = 0
  draw.on('finish', () => closed++)
  const click = ({ lng, lat }: { lng: number; lat: number }) => {
    const event = {
      lng,
      lat,
      containerX: lng * PIXELS,
      containerY: lat * PIXELS,
      button: 'left' as const,
      heldKeys: [],
      isContextMenu: false,
    }
    polygon.onMouseMove(event)
    polygon.onClick(event)
  }
  const laid = () => {
    const shape = draw.getSnapshot().find(feature => feature.geometry.type === 'Polygon')
    const ring = ((shape?.geometry.coordinates ?? [[]]) as [number, number][][])[0]
    return ring.slice(0, pointsLaid(draw)).map(([lng, lat]) => p(lng, lat))
  }
  return { draw, roads: createRoadLaying(draw, polygon), click, laid, closed: () => closed }
}

describe('createRoadLaying', () => {
  it('has no side before the second point', () => {
    const { roads, click } = start()
    expect(roads.lastSide()).toBeNull()
    click(p(0, 0))
    expect(roads.lastSide()).toBeNull()
    click(p(0.01, 0))
    expect(roads.lastSide()).toEqual([p(0, 0), p(0.01, 0)])
  })

  it('lays a road in place of the last side, without closing the zone', () => {
    const { roads, click, laid, closed } = start()
    click(p(0, 0))
    click(p(0.01, 0))
    roads.layRoad(ROAD)
    expect(laid()).toEqual(ROAD)
    expect(roads.endsOnRoad()).toBe(true)
    click(p(0.01, 0.01))
    expect(laid()).toEqual([...ROAD, p(0.01, 0.01)])
    expect(roads.endsOnRoad()).toBe(false)
    expect(closed()).toBe(0)
    click(ROAD[0])
    expect(closed()).toBe(1)
  })

  it('goes back to the straight line, corners included', () => {
    const { roads, click, laid } = start()
    click(p(0, 0))
    click(p(0.01, 0))
    roads.layRoad(ROAD)
    roads.straighten()
    expect(laid()).toEqual([p(0, 0), p(0.01, 0)])
    expect(roads.endsOnRoad()).toBe(false)
  })

  it('takes back a road that shortened the one before', () => {
    const { roads, click, laid } = start()
    click(p(0, 0))
    click(p(0.01, 0))
    roads.layRoad(ROAD)
    click(p(0.0095, 0.01))
    // This one leaves the first road some 45 metres before its end.
    roads.layRoad([p(0.0099, 0), p(0.0095, 0), p(0.0095, 0.01)])
    const joint = laid()[3]
    expect(laid()).toEqual([...ROAD.slice(0, 3), joint, p(0.0095, 0.01)])
    expect(joint.lng).toBeCloseTo(0.0095, 6)
    roads.undoLast()
    expect(laid()).toEqual([...ROAD, p(0.0095, 0.01)])
    roads.undoLast()
    expect(laid()).toEqual(ROAD)
    expect(roads.endsOnRoad()).toBe(true)
  })

  it('takes back the last points one by one, and a road whole', () => {
    const { roads, click, laid } = start()
    click(p(0, 0))
    click(p(0.01, 0))
    roads.layRoad(ROAD)
    click(p(0.01, 0.01))
    const second = [p(0.0099, 0), p(0.0105, 0.005), p(0.01, 0.0099)]
    roads.layRoad(second)
    expect(laid()).toEqual([...ROAD.slice(0, 3), ...second])
    roads.undoLast()
    expect(laid()).toEqual([...ROAD, p(0.01, 0.01)])
    roads.undoLast()
    expect(laid()).toEqual(ROAD)
    roads.undoLast()
    expect(laid()).toEqual([p(0, 0), p(0.01, 0)])
    roads.undoLast()
    expect(laid()).toEqual([p(0, 0)])
  })

  it('says when it lays points itself, so that they go nowhere else', () => {
    const { draw, roads, click } = start()
    click(p(0, 0))
    click(p(0.01, 0))
    const seen: boolean[] = []
    draw.on('change', () => seen.push(roads.isLaying()))
    roads.layRoad(ROAD)
    expect(seen.at(-1)).toBe(true)
    expect(roads.isLaying()).toBe(false)
  })
})
