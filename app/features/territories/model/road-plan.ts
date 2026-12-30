import { METRES_PER_DEGREE, type ZonePoint } from './territory-zone'

// The flat plan roads are measured on, in metres around a place. Free of server code.

export type PlanPoint = [x: number, y: number]

export function planAround({ lat, lng }: ZonePoint) {
  const metresPerLng = METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180)
  return {
    project: (point: ZonePoint): PlanPoint => [(point.lng - lng) * metresPerLng, (point.lat - lat) * METRES_PER_DEGREE],
    place: ([x, y]: PlanPoint): ZonePoint => ({ lat: lat + y / METRES_PER_DEGREE, lng: lng + x / metresPerLng }),
  }
}

export const apart = (a: PlanPoint, b: PlanPoint) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** The place of a segment nearest to a point: how far along it (0 to 1), where, and how far away. */
export function nearestOn(point: PlanPoint, from: PlanPoint, to: PlanPoint) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]]
  const length = dx * dx + dy * dy
  const along =
    length === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / length))
  const place: PlanPoint = [from[0] + along * dx, from[1] + along * dy]
  return { along, place, away: apart(point, place) }
}

/** Where two segments cross, and how far along each (0 to 1); null when they don't, or only touch by an end. */
export function crossingOf(from: PlanPoint, to: PlanPoint, otherFrom: PlanPoint, otherTo: PlanPoint) {
  const [ax, ay] = [to[0] - from[0], to[1] - from[1]]
  const [bx, by] = [otherTo[0] - otherFrom[0], otherTo[1] - otherFrom[1]]
  const turn = ax * by - ay * bx
  if (Math.abs(turn) < 1e-9) return null
  const [ox, oy] = [otherFrom[0] - from[0], otherFrom[1] - from[1]]
  const along = (ox * by - oy * bx) / turn
  const alongOther = (ox * ay - oy * ax) / turn
  if (along <= 0 || along >= 1 || alongOther <= 0 || alongOther >= 1) return null
  const place: PlanPoint = [from[0] + along * ax, from[1] + along * ay]
  return { along, alongOther, place }
}
