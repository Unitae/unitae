import { trimJoint } from './road-joint'
import { metresBetween } from './road-route'
import type { ZonePoint } from './territory-zone'
import { snapToNeighbours } from './zone-drawing'
import type { NeighbourZone } from './zoning.type'

// An edge of a zone that follows a road.

export type RoadAnswer = { found: true; path: ZonePoint[] } | { found: false; why: 'no-road' | 'too-far' }

export type ZoneSide = [from: ZonePoint, to: ZonePoint]

/** A point this near a neighbour's edge is one that stuck to it. */
const STUCK_METRES = 0.1
const isStuck = (point: ZonePoint, neighbours: readonly NeighbourZone[]) =>
  snapToNeighbours(point, neighbours, STUCK_METRES) != null
/** A corner this near the road's end is that end. */
const SAME_PLACE_METRES = 0.25

/**
 * The points an edge takes along a road. Its corners move onto the road, except one stuck to a neighbouring zone:
 * moving it would open a gap, or an overlap, between the two.
 */
export function roadEdge([from, to]: ZoneSide, path: ZonePoint[], neighbours: readonly NeighbourZone[]): ZonePoint[] {
  let points = path
  if (isStuck(from, neighbours))
    points = [from, ...(metresBetween(from, points[0]) <= SAME_PLACE_METRES ? points.slice(1) : points)]
  if (isStuck(to, neighbours)) {
    const last = points[points.length - 1]
    points = [...(metresBetween(to, last) <= SAME_PLACE_METRES ? points.slice(0, -1) : points), to]
  }
  return points
}

/** The two corners of a zone's side: the one at `index` and the next. */
export const sideOf = (zone: ZonePoint[], index: number): ZoneSide => [zone[index], zone[(index + 1) % zone.length]]

/** The zone with one of its sides, corners included, replaced by these points. */
export function withSide(zone: ZonePoint[], index: number, points: ZonePoint[]): ZonePoint[] {
  const next = (index + 1) % zone.length
  const corners = zone.map((corner, i) => (i === index ? points[0] : i === next ? points[points.length - 1] : corner))
  return [...corners.slice(0, index + 1), ...points.slice(1, -1), ...corners.slice(index + 1)]
}

/** The points laid so far with a road after them: joined where the two meet, unless the corner is a neighbour's. */
export function joinRoad(laid: ZonePoint[], road: ZonePoint[], neighbours: readonly NeighbourZone[]): ZonePoint[] {
  const line = [...laid, ...road]
  return laid.length === 0 || isStuck(road[0], neighbours) ? line : trimJoint(line, laid.length)
}

/** The zone with a road in place of one of its sides, joined to the sides before and after it. */
export function withRoad(
  zone: ZonePoint[],
  index: number,
  road: ZonePoint[],
  neighbours: readonly NeighbourZone[],
): ZonePoint[] {
  return [road[0], road[road.length - 1]].reduce(
    (ring, corner) => {
      const at = ring.indexOf(corner)
      if (at < 0 || isStuck(corner, neighbours)) return ring
      // The corner in the middle, so that both sides of it are at hand; the ring starts where it did when nothing moves.
      const middle = Math.floor(ring.length / 2)
      const turned = ring.map((_, i) => ring[(at - middle + i + ring.length) % ring.length])
      const trimmed = trimJoint(turned, middle)
      return trimmed === turned || trimmed.length < 3 ? ring : trimmed
    },
    withSide(zone, index, road),
  )
}

/** The side of a drawn zone under a click, its corners given in pixels; null beside them all. */
export function sideAt(
  corners: readonly { x: number; y: number }[],
  at: { x: number; y: number },
  reach: number,
): number | null {
  let nearest: { index: number; away: number } | null = null
  for (const [index, from] of corners.entries()) {
    const to = corners[(index + 1) % corners.length]
    // The small point in the middle of a side adds one: a click on it is not about the side.
    if (Math.hypot((from.x + to.x) / 2 - at.x, (from.y + to.y) / 2 - at.y) <= reach) return null
    const [dx, dy] = [to.x - from.x, to.y - from.y]
    const length = dx * dx + dy * dy
    const along = length === 0 ? 0 : Math.max(0, Math.min(1, ((at.x - from.x) * dx + (at.y - from.y) * dy) / length))
    const away = Math.hypot(from.x + along * dx - at.x, from.y + along * dy - at.y)
    if (away <= reach && (nearest == null || away < nearest.away)) nearest = { index, away }
  }
  return nearest?.index ?? null
}
