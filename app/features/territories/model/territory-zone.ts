/**
 * The zone of a territory: one ring of points on the map, in one piece, with no hole. The editor and the server share
 * these rules. Distances are measured on a flat plan around the shape, which is exact to a few centimetres at the size
 * of a congregation.
 */
export interface ZonePoint {
  lat: number
  lng: number
}

export type ZoneProblem = 'too-few-points' | 'too-many-points' | 'crosses-itself' | 'no-area'

export const MAX_ZONE_POINTS = 500

/** An entrance this close to the line is on it, hence inside. */
const EDGE_METRES = 0.05
/** Ground both zones hold must reach this far from their edges: two zones drawn along one street may brush. */
const OVERLAP_DEPTH_METRES = 0.5
const MIN_AREA_SQUARE_METRES = 1
const METRES_PER_DEGREE = 111_320

type Point = [x: number, y: number]
type Segment = [from: Point, to: Point]

const samePoint = (a: ZonePoint, b: ZonePoint) => a.lat === b.lat && a.lng === b.lng

/** The ring as it is stored: no point twice in a row, the first one repeated at the end. */
export function closeZone(points: ZonePoint[]): ZonePoint[] {
  const ring = points.filter((point, i) => i === 0 || !samePoint(point, points[i - 1]))
  const [first] = ring
  if (first == null || (ring.length > 1 && samePoint(first, ring[ring.length - 1]))) return ring
  return [...ring, first]
}

export function zoneBounds(zone: ZonePoint[]) {
  const lats = zone.map(point => point.lat)
  const lngs = zone.map(point => point.lng)
  return { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lngs), east: Math.max(...lngs) }
}

function plan(origin: ZonePoint): (point: ZonePoint) => Point {
  const metresPerLng = METRES_PER_DEGREE * Math.cos((origin.lat * Math.PI) / 180)
  return ({ lat, lng }) => [(lng - origin.lng) * metresPerLng, (lat - origin.lat) * METRES_PER_DEGREE]
}

function sides(zone: ZonePoint[], project: (point: ZonePoint) => Point): Segment[] {
  const ring = closeZone(zone).map(project)
  return ring.slice(1).map((to, i) => [ring[i], to])
}

function distanceToSegment([x, y]: Point, [[x1, y1], [x2, y2]]: Segment): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const length = dx * dx + dy * dy
  const along = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length))
  return Math.hypot(x - x1 - along * dx, y - y1 - along * dy)
}

const distanceToEdge = (point: Point, segments: Segment[]) =>
  Math.min(...segments.map(segment => distanceToSegment(point, segment)))

/** Where the horizontal line at `y` cuts the shape, from left to right: inside between each pair. */
function cutsAt(y: number, segments: Segment[]): number[] {
  return segments
    .filter(([[, y1], [, y2]]) => y1 > y !== y2 > y)
    .map(([[x1, y1], [x2, y2]]) => x1 + ((y - y1) * (x2 - x1)) / (y2 - y1))
    .sort((a, b) => a - b)
}

export function zoneContains(zone: ZonePoint[], point: ZonePoint): boolean {
  const project = plan(point)
  const segments = sides(zone, project)
  if (segments.length === 0) return false
  const here = project(point)
  if (distanceToEdge(here, segments) <= EDGE_METRES) return true
  return cutsAt(here[1], segments).filter(x => x > here[0]).length % 2 === 1
}

const turn = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)

function crossing([a, b]: Segment, [c, d]: Segment): Point | null {
  const fromA = turn(c, d, a)
  const fromB = turn(c, d, b)
  if (fromA > 0 === fromB > 0 || turn(a, b, c) > 0 === turn(a, b, d) > 0) return null
  const along = fromA / (fromA - fromB)
  return [a[0] + along * (b[0] - a[0]), a[1] + along * (b[1] - a[1])]
}

const touches = (one: Segment, other: Segment) =>
  crossing(one, other) != null ||
  one.some(point => distanceToSegment(point, other) === 0) ||
  other.some(point => distanceToSegment(point, one) === 0)

/** The next side starts where this one ends: they may only fold back on each other. */
function foldsBack([a, corner]: Segment, [, b]: Segment): boolean {
  const ahead = (a[0] - corner[0]) * (b[0] - corner[0]) + (a[1] - corner[1]) * (b[1] - corner[1])
  return ahead > 0 && turn(a, corner, b) === 0
}

function crossesItself(segments: Segment[]): boolean {
  const last = segments.length - 1
  return segments.some((one, i) =>
    segments.slice(i + 1).some((other, offset) => {
      const j = i + 1 + offset
      if (j === i + 1) return foldsBack(one, other)
      if (i === 0 && j === last) return foldsBack(other, one)
      return touches(one, other)
    }),
  )
}

/** Why a drawn shape can't be a zone, or null when it can. */
export function zoneProblem(points: ZonePoint[]): ZoneProblem | null {
  const ring = closeZone(points)
  if (new Set(ring.map(({ lat, lng }) => `${lat},${lng}`)).size < 3) return 'too-few-points'
  if (ring.length - 1 > MAX_ZONE_POINTS) return 'too-many-points'

  const segments = sides(ring, plan(ring[0]))
  if (crossesItself(segments)) return 'crosses-itself'
  const area = Math.abs(segments.reduce((sum, [[x1, y1], [x2, y2]]) => sum + x1 * y2 - x2 * y1, 0)) / 2
  return area < MIN_AREA_SQUARE_METRES ? 'no-area' : null
}

const pairs = (cuts: number[]) => cuts.flatMap((from, i) => (i % 2 === 0 ? [[from, cuts[i + 1]]] : []))

/**
 * Whether two zones hold the same ground. Between two heights where a corner lies or two sides cross, the shapes are
 * plain bands: a point in the middle of each band they share says whether they overlap for real or only brush.
 */
export function zonesOverlap(one: ZonePoint[], other: ZonePoint[]): boolean {
  const a = zoneBounds(one)
  const b = zoneBounds(other)
  if (a.south > b.north || b.south > a.north || a.west > b.east || b.west > a.east) return false

  const project = plan(one[0])
  const mine = sides(one, project)
  const theirs = sides(other, project)
  const all = [...mine, ...theirs]
  const crossings = mine.flatMap(side => theirs.map(that => crossing(side, that))).filter(point => point != null)
  const heights = [...all.map(([[, y]]) => y), ...crossings.map(([, y]) => y)].sort((y1, y2) => y1 - y2)

  return heights.slice(1).some((top, i) => {
    const bottom = heights[i]
    if (top === bottom) return false
    return [0.25, 0.5, 0.75].some(part => {
      const y = bottom + part * (top - bottom)
      const held = pairs(cutsAt(y, theirs))
      return pairs(cutsAt(y, mine)).some(([from, to]) =>
        held.some(([left, right]) => {
          const west = Math.max(from, left)
          const east = Math.min(to, right)
          return east > west && distanceToEdge([(west + east) / 2, y], all) > OVERLAP_DEPTH_METRES
        }),
      )
    })
  })
}
