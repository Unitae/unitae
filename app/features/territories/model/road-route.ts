import { apart, crossingOf, nearestOn, type PlanPoint, planAround } from './road-plan'
import type { ZonePoint } from './territory-zone'

// The way along the roads between two points of a zone. It draws an edge, not a trip: one-way streets don't count, and
// two roads that cross meet there even when one is a bridge. Free of server code.

export interface RoadSegment {
  from: ZonePoint
  to: ZonePoint
  /** A footpath or a service road: taken only when it is clearly shorter than the streets. */
  minor: boolean
}

/** Two points further apart than this are not joined: the roads to read would cover a whole town. */
export const MAX_ROAD_SPAN_METRES = 2000

/** How far from a point its road may be. */
const REACH_METRES = 30
/** Past this many times the straight line, the way goes round a block rather than along the edge. */
const MAX_DETOUR = 3
const MINOR_WEIGHT = 1.6
/** What a metre between a point and its road weighs: enough to prefer the nearest road, not the pavement beside it. */
const OFF_ROAD_WEIGHT = 3
/** Ends of roads this close are the same place: the base map rounds to some 20 cm. */
const SAME_PLACE_METRES = 0.6
/** Well under the overlap two zones may have: two that follow one street from different corners don't touch. */
const SIMPLIFY_METRES = 0.25
const CELL_METRES = 40

export function metresBetween(a: ZonePoint, b: ZonePoint): number {
  const { project } = planAround({ lat: (a.lat + b.lat) / 2, lng: a.lng })
  return apart(project(a), project(b))
}

interface Piece {
  from: PlanPoint
  to: PlanPoint
  weight: number
  /** Where other roads, or an end of the way, meet it. */
  cuts: { along: number; place: PlanPoint }[]
}

/** The pieces near each place, so that each is compared with its neighbours only. */
function pieceGrid(pieces: Piece[]) {
  const cells = new Map<string, Piece[]>()
  const cellOf = (value: number) => Math.floor(value / CELL_METRES)
  for (const piece of pieces) {
    const { from, to } = piece
    for (let x = cellOf(Math.min(from[0], to[0]) - 1); x <= cellOf(Math.max(from[0], to[0]) + 1); x++) {
      for (let y = cellOf(Math.min(from[1], to[1]) - 1); y <= cellOf(Math.max(from[1], to[1]) + 1); y++) {
        const key = `${x},${y}`
        const cell = cells.get(key)
        if (cell == null) cells.set(key, [piece])
        else cell.push(piece)
      }
    }
  }
  return { cells, at: ([x, y]: PlanPoint) => cells.get(`${cellOf(x)},${cellOf(y)}`) ?? [] }
}

function cutWhereCrossing(one: Piece, other: Piece) {
  const crossing = crossingOf(one.from, one.to, other.from, other.to)
  if (crossing == null) return
  const { along, alongOther, place } = crossing
  one.cuts.push({ along, place })
  other.cuts.push({ along: alongOther, place })
}

/** Cuts the roads that end along another. */
function cutWhereEnding(piece: Piece, others: Piece[], end: PlanPoint) {
  for (const other of others) {
    if (other === piece) continue
    const { along, away } = nearestOn(end, other.from, other.to)
    if (away <= SAME_PLACE_METRES && along > 0 && along < 1) other.cuts.push({ along, place: end })
  }
}

/** Cuts the roads where they meet: the base map drops the points a straight street has at its crossings. */
function cutAtJunctions(pieces: Piece[]) {
  const grid = pieceGrid(pieces)
  for (const piece of pieces) {
    cutWhereEnding(piece, grid.at(piece.from), piece.from)
    cutWhereEnding(piece, grid.at(piece.to), piece.to)
  }
  // Two pieces may share several cells: a cut made twice is one place.
  for (const cell of grid.cells.values()) {
    cell.forEach((one, i) => {
      for (const other of cell.slice(i + 1)) cutWhereCrossing(one, other)
    })
  }
}

interface Place {
  at: PlanPoint
  links: { to: number; cost: number }[]
}

/** The places the roads join, and which place a point is. */
function createNetwork() {
  const places: Place[] = []
  const cells = new Map<string, number[]>()
  const cellOf = (value: number) => Math.floor(value / SAME_PLACE_METRES)
  const add = (at: PlanPoint) => {
    places.push({ at, links: [] })
    return places.length - 1
  }
  const placeAt = (at: PlanPoint): number => {
    const [column, row] = [cellOf(at[0]), cellOf(at[1])]
    for (let x = column - 1; x <= column + 1; x++) {
      for (let y = row - 1; y <= row + 1; y++) {
        const found = cells.get(`${x},${y}`)?.find(index => apart(places[index].at, at) <= SAME_PLACE_METRES)
        if (found != null) return found
      }
    }
    const index = add(at)
    const key = `${column},${row}`
    cells.set(key, [...(cells.get(key) ?? []), index])
    return index
  }
  const link = (one: number, other: number, cost: number) => {
    if (one === other) return
    places[one].links.push({ to: other, cost })
    places[other].links.push({ to: one, cost })
  }
  return { places, add, placeAt, link }
}

interface Step {
  place: number
  cost: number
}

/** A binary heap: the smallest cost first. */
function createQueue() {
  const heap: Step[] = []
  const costAt = (i: number) => heap[i]?.cost ?? Number.POSITIVE_INFINITY
  const swap = (i: number, j: number) => {
    ;[heap[i], heap[j]] = [heap[j], heap[i]]
  }
  const sink = (i: number) => {
    const [left, right] = [2 * i + 1, 2 * i + 2]
    const least = costAt(right) < costAt(left) ? right : left
    if (costAt(least) >= costAt(i)) return
    swap(i, least)
    sink(least)
  }
  return {
    push(step: Step) {
      let i = heap.push(step) - 1
      for (let parent = (i - 1) >> 1; i > 0 && costAt(parent) > costAt(i); parent = (i - 1) >> 1) {
        swap(i, parent)
        i = parent
      }
    },
    pop(): Step | undefined {
      if (heap.length === 0) return undefined
      swap(0, heap.length - 1)
      const first = heap.pop()
      if (heap.length > 0) sink(0)
      return first
    },
  }
}

/** The cheapest way from a place to another, or null. */
function cheapestWay(places: Place[], start: number, goal: number): number[] | null {
  const costs = new Map([[start, 0]])
  const cameFrom = new Map<number, number>()
  const queue = createQueue()
  queue.push({ place: start, cost: 0 })
  for (let next = queue.pop(); next != null; next = queue.pop()) {
    const { place, cost } = next
    if (place === goal) break
    if (cost > (costs.get(place) ?? 0)) continue
    for (const link of places[place].links) {
      const total = cost + link.cost
      if (total >= (costs.get(link.to) ?? Number.POSITIVE_INFINITY)) continue
      costs.set(link.to, total)
      cameFrom.set(link.to, place)
      queue.push({ place: link.to, cost: total })
    }
  }
  if (!cameFrom.has(goal)) return null
  const way = [goal]
  for (let place = cameFrom.get(goal); place != null; place = cameFrom.get(place)) way.push(place)
  return way.reverse()
}

/** The line without the points it can do without. */
function simplified(line: PlanPoint[]): PlanPoint[] {
  if (line.length < 3) return line
  let [furthest, away] = [0, 0]
  for (let i = 1; i < line.length - 1; i++) {
    const distance = nearestOn(line[i], line[0], line[line.length - 1]).away
    if (distance > away) [furthest, away] = [i, distance]
  }
  if (away <= SIMPLIFY_METRES) return [line[0], line[line.length - 1]]
  return [...simplified(line.slice(0, furthest + 1)).slice(0, -1), ...simplified(line.slice(furthest))]
}

/**
 * The way along the roads from one point to another, both ends on the road beside them. Null when either has no road
 * near it, when none joins them, or when the way is too long a detour.
 */
export function followRoads(roads: readonly RoadSegment[], from: ZonePoint, to: ZonePoint): ZonePoint[] | null {
  const { project, place: onMap } = planAround({ lat: (from.lat + to.lat) / 2, lng: from.lng })
  const pieces = roads.map(
    (road): Piece => ({
      from: project(road.from),
      to: project(road.to),
      weight: road.minor ? MINOR_WEIGHT : 1,
      cuts: [],
    }),
  )
  cutAtJunctions(pieces)

  const { places, add, placeAt, link } = createNetwork()
  const ends = [from, to].map(point => {
    const at = project(point)
    const near = pieces.flatMap(piece => {
      const { along, place, away } = nearestOn(at, piece.from, piece.to)
      if (away > REACH_METRES) return []
      piece.cuts.push({ along, place })
      return [{ place, away }]
    })
    return { end: add(at), near }
  })
  for (const { from: start, to: stop, weight, cuts } of pieces) {
    const stops = [start, ...cuts.sort((a, b) => a.along - b.along).map(cut => cut.place), stop].map(placeAt)
    for (let i = 1; i < stops.length; i++) {
      link(stops[i - 1], stops[i], apart(places[stops[i - 1]].at, places[stops[i]].at) * weight)
    }
  }
  for (const { end, near } of ends)
    for (const { place, away } of near) link(end, placeAt(place), away * OFF_ROAD_WEIGHT)

  // The points themselves only lead to their roads: the way starts and ends on these.
  const way = cheapestWay(places, ends[0].end, ends[1].end)?.slice(1, -1)
  if (way == null || way.length < 2) return null
  const line = way.map(place => places[place].at)
  const length = line.slice(1).reduce((sum, point, i) => sum + apart(line[i], point), 0)
  if (length > MAX_DETOUR * apart(project(from), project(to))) return null
  return simplified(line).map(onMap)
}
