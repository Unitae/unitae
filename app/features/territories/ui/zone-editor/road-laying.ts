import type { TerraDraw, TerraDrawPolygonMode } from 'terra-draw'

import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { joinRoad, type ZoneSide } from '~/features/territories/model/zone-road'
import type { NeighbourZone } from '~/features/territories/model/zoning.type'
import { pointsLaid, roundedPosition } from '../card-overlay-draw'

// The points of a road laid in a zone that is still being drawn. terra-draw only takes points one click at a time, so
// the page clicks for the person, and remembers each road to take it back whole.

/** Far off the screen: terra-draw closes a zone on a click near its first or last point, measured there. */
const OFF_SCREEN = -1e7

interface LaidRoad {
  /** How many points the zone had once the road was laid: it is the last thing drawn while that is still so. */
  count: number
  /** The points before it, its side's two corners included. */
  before: ZonePoint[]
}

const samePlace = (one: ZonePoint, other: ZonePoint) => {
  const [a, b] = [roundedPosition(one), roundedPosition(other)]
  return a[0] === b[0] && a[1] === b[1]
}

export function createRoadLaying(draw: TerraDraw, polygon: TerraDrawPolygonMode) {
  const roads: LaidRoad[] = []
  let laying = false

  const pointsOf = (): ZonePoint[] => {
    const shape = draw.getSnapshot().find(feature => feature.geometry.type === 'Polygon')
    if (shape == null) return []
    const [ring] = shape.geometry.coordinates as [number, number][][]
    return ring.slice(0, pointsLaid(draw)).map(([lng, lat]) => ({ lat, lng }))
  }
  const undo = (times: number) => {
    for (let i = 0; i < times; i++) polygon.undo()
  }
  const lay = (points: ZonePoint[]) => {
    laying = true
    try {
      for (const point of points) {
        const [lng, lat] = roundedPosition(point)
        const event = {
          lng,
          lat,
          containerX: OFF_SCREEN,
          containerY: OFF_SCREEN,
          button: 'left' as const,
          heldKeys: [],
          isContextMenu: false,
        }
        polygon.onMouseMove(event)
        polygon.onClick(event)
      }
    } finally {
      laying = false
    }
  }
  /** Undoes and lays what it takes for the zone to have these points. */
  const changeTo = (points: ZonePoint[]) => {
    const laid = pointsOf()
    let same = 0
    while (same < laid.length && same < points.length && samePlace(laid[same], points[same])) same++
    undo(laid.length - same)
    lay(points.slice(same))
  }
  const endsOnRoad = () => roads.length > 0 && roads[roads.length - 1].count === pointsLaid(draw)
  const straighten = () => {
    const last = endsOnRoad() ? roads.pop() : undefined
    if (last == null) return false
    changeTo(last.before)
    return true
  }

  return {
    /** True while the page lays a road: its points go where the road is, not to a neighbour near it. */
    isLaying: () => laying,
    endsOnRoad,
    /** The side between the last two points laid; null before the second. */
    lastSide(): ZoneSide | null {
      const [from, to] = pointsOf().slice(-2)
      return to == null ? null : [from, to]
    },
    /** Puts a road in place of the last side, its two corners included. */
    layRoad(road: ZonePoint[], neighbours: readonly NeighbourZone[]) {
      const before = pointsOf()
      if (before.length < 2) return
      changeTo(joinRoad(before.slice(0, -2), road, neighbours))
      roads.push({ count: pointsLaid(draw), before })
    },
    straighten,
    /** Takes back the last point, or the last road whole. */
    undoLast() {
      if (!straighten()) polygon.undo()
    },
  }
}
