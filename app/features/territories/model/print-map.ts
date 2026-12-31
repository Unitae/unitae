import type { ZonePoint } from '~/features/territories/model/territory-zone'

// The maps printed on a territory's card: where what they show sits on the paper, and which tiles that takes; for the
// map of a zone, where the street names go too. Lengths are in points. Free of server code.

export type PagePoint = [x: number, y: number]

export interface PrintSize {
  width: number
  height: number
}

/** What the map paints, from the ground up; each is one SVG path, empty when there is nothing of it. */
export const PRINT_SHAPES = ['park', 'water', 'building', 'path', 'rail', 'minorRoad', 'majorRoad'] as const
export type PrintShape = (typeof PRINT_SHAPES)[number]

export interface PrintLabel {
  name: string
  x: number
  y: number
  /** In degrees, never upside down. */
  angle: number
}

export interface PrintMap extends PrintSize {
  shapes: Record<PrintShape, string>
  labels: PrintLabel[]
  zone: string
  /** How wide a street is drawn, 1 being a neighbourhood's zone. */
  strokeScale: number
}

export interface PrintFrame extends PrintSize {
  zoom: number
  /** The tiles the paper shows, as [x, y]. Without one in the rectangle around the zone, the zone may have a hole. */
  tiles: { at: [number, number]; underZone: boolean }[]
  strokeScale: number
  /** Buildings only where they are big enough to be told apart. */
  showsBuildings: boolean
  /** From a place on the web-mercator square, whose sides go from 0 to 1. */
  toPage: (x: number, y: number) => PagePoint
}

/** The share of the paper the zone takes, so that the streets around it show. */
const ZONE_SHARE = 0.84
const TILE_POINTS = 256
/** A tiny zone is not enlarged past this zoom: a building or two would fill the card. */
const CLOSEST_ZOOM = 18
/** The base map holds its buildings, whole, from here. */
const BUILDINGS_ZOOM = 15
const BUILDINGS_MIN_ENLARGEMENT = 0.6
const NEIGHBOURHOOD_ZOOM = 15.3
/** The base map names its small streets from here: a wide zone takes these tiles too, unless they are too many. */
const STREET_NAMES_ZOOM = 14
const MOST_TILES = 24

const mercatorX = (lng: number) => (lng + 180) / 360
const mercatorY = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export interface FrameOptions {
  /** How far a small zone, or a single place, may be enlarged. */
  closestZoom?: number
  /** Whether the map writes the names of the small streets, which only deep tiles hold. */
  namesStreets?: boolean
}

/** Centres the zone on the paper, as large as it fits. `maxZoom` is the deepest one the base map holds. */
export function printFrame(
  zone: ZonePoint[],
  { width, height }: PrintSize,
  maxZoom: number,
  { closestZoom = CLOSEST_ZOOM, namesStreets = true }: FrameOptions = {},
): PrintFrame {
  const xs = zone.map(point => mercatorX(point.lng))
  const ys = zone.map(point => mercatorY(point.lat))
  const [west, east] = [Math.min(...xs), Math.max(...xs)]
  const [north, south] = [Math.min(...ys), Math.max(...ys)]
  const middle = [(west + east) / 2, (north + south) / 2]
  const scale = Math.min(
    (width * ZONE_SHARE) / (east - west),
    (height * ZONE_SHARE) / (south - north),
    TILE_POINTS * 2 ** closestZoom,
  )

  /** The first and last tiles between two places, at a zoom. */
  const tilesBetween = (from: number, to: number, zoom: number) =>
    [from, to].map(place => clamp(Math.floor(place * 2 ** zoom), 0, 2 ** zoom - 1))
  const columnsAt = (zoom: number) => tilesBetween(middle[0] - width / 2 / scale, middle[0] + width / 2 / scale, zoom)
  const rowsAt = (zoom: number) => tilesBetween(middle[1] - height / 2 / scale, middle[1] + height / 2 / scale, zoom)
  const countAt = (zoom: number) =>
    [columnsAt(zoom), rowsAt(zoom)].reduce((count, [first, last]) => count * (last - first + 1), 1)

  const fitting = clamp(Math.round(Math.log2(scale / TILE_POINTS)), 0, maxZoom)
  const naming = Math.min(STREET_NAMES_ZOOM, maxZoom)
  const zoom = namesStreets && fitting < naming && countAt(naming) <= MOST_TILES ? naming : fitting
  const side = 2 ** zoom

  const [firstColumn, lastColumn] = columnsAt(zoom)
  const [firstRow, lastRow] = rowsAt(zoom)
  const [zoneWest, zoneEast] = tilesBetween(west, east, zoom)
  const [zoneNorth, zoneSouth] = tilesBetween(north, south, zoom)
  const tiles: PrintFrame['tiles'] = []
  for (let y = firstRow; y <= lastRow; y++) {
    for (let x = firstColumn; x <= lastColumn; x++) {
      const underZone = x >= zoneWest && x <= zoneEast && y >= zoneNorth && y <= zoneSouth
      tiles.push({ at: [x, y], underZone })
    }
  }

  return {
    width,
    height,
    zoom,
    tiles,
    strokeScale: clamp(scale / TILE_POINTS / 2 ** NEIGHBOURHOOD_ZOOM, 0.6, 1.6),
    showsBuildings: zoom >= BUILDINGS_ZOOM && scale / TILE_POINTS / side >= BUILDINGS_MIN_ENLARGEMENT,
    toPage: (x, y) => [(x - middle[0]) * scale + width / 2, (y - middle[1]) * scale + height / 2],
  }
}

export const zoneOnPage = (frame: PrintFrame, zone: ZonePoint[]): PagePoint[] =>
  zone.map(point => frame.toPage(mercatorX(point.lng), mercatorY(point.lat)))

/** Roads are drawn wider than their line: one just off the paper still shows its edge. */
const BLEED = 10

/** Whether any of a shape may show: a park all around the paper has every corner off it. */
function reachesPage(points: PagePoint[], { width, height }: PrintSize): boolean {
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  return (
    Math.min(...xs) <= width + BLEED &&
    Math.max(...xs) >= -BLEED &&
    Math.min(...ys) <= height + BLEED &&
    Math.max(...ys) >= -BLEED
  )
}

/** The lines as one SVG path, without those off the paper. */
export function pathOf(lines: PagePoint[][], size: PrintSize, { closed }: { closed: boolean }): string {
  return lines
    .filter(line => line.length > 1 && reachesPage(line, size))
    .map(line => `M${line.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}${closed ? 'Z' : ''}`)
    .join('')
}

export interface PrintStreet {
  name: string
  major: boolean
  lines: PagePoint[][]
}

export const LABEL_SIZE = 6.2
/** The credits are in the bottom right corner; the names of the streets keep off the whole strip. */
export const CREDITS_HEIGHT = 11
export const CREDITS_WIDTH = 104
/** A letter's average width, as a share of the text's size. */
export const LETTER_WIDTH = 0.56
/** A name may be a little longer than the straight stretch it sits on. */
const MIN_STRETCH_SHARE = 0.75
/** How far a stretch may bend, in radians, and still be read as straight. */
const MAX_BEND = 0.22
/** How far a street may stray from the line its name is written on: further, the name would leave the street. */
const MAX_STRAY = 2.5
/** A stretch stops there: each point is compared with all those before it, and a real street's has far fewer. */
const MOST_POINTS = 60
const LABEL_MARGIN = 7
const LABEL_GAP = 7
const LABEL_STEP = 4

interface Stretch extends PrintLabel {
  major: boolean
  length: number
  /** In radians. */
  turn: number
  width: number
}

const between = (a: PagePoint, b: PagePoint) => Math.atan2(b[1] - a[1], b[0] - a[0])

function bend(one: number, other: number): number {
  const difference = Math.abs(one - other)
  return difference > Math.PI ? 2 * Math.PI - difference : difference
}

/** The part of a segment that is on the paper; null when there is none, or when its ends are no numbers. */
export function segmentOnPage([x, y]: PagePoint, [toX, toY]: PagePoint, { width, height }: PrintSize) {
  let [start, end] = [0, 1]
  for (const [from, move, max] of [
    [x, toX - x, width],
    [y, toY - y, height],
  ]) {
    if (move === 0 && (from < 0 || from > max)) return null
    if (move === 0) continue
    const [one, other] = [-from / move, (max - from) / move]
    start = Math.max(start, Math.min(one, other))
    end = Math.min(end, Math.max(one, other))
  }
  if (!(start < end)) return null
  const at = (share: number): PagePoint => [x + (toX - x) * share, y + (toY - y) * share]
  return { from: at(start), to: at(end), enters: start > 0, leaves: end < 1 }
}

/** A street's line cut to the paper: a name is centred on what shows of the street. */
function piecesOnPage(line: PagePoint[], size: PrintSize): PagePoint[][] {
  const pieces: PagePoint[][] = []
  let open = false
  for (let i = 0; i < line.length - 1; i++) {
    const part = segmentOnPage(line[i], line[i + 1], size)
    if (part == null) {
      open = false
      continue
    }
    if (open && !part.enters) pieces[pieces.length - 1].push(part.to)
    else pieces.push([part.from, part.to])
    open = !part.leaves
  }
  return pieces
}

/** Whether the points between two others of a line stay close to the straight line that joins them. */
function staysClose(line: PagePoint[], start: number, end: number): boolean {
  const [[x, y], [toX, toY]] = [line[start], line[end]]
  const length = Math.hypot(toX - x, toY - y)
  return line
    .slice(start + 1, end)
    .every(([px, py]) => Math.abs((toX - x) * (py - y) - (toY - y) * (px - x)) <= MAX_STRAY * length)
}

/** From each point of a line, the nearly straight stretch that starts there. */
function straightStretches(line: PagePoint[]): [PagePoint, PagePoint][] {
  return line.slice(0, -1).map((from, i) => {
    const heading = between(from, line[i + 1])
    let end = i + 1
    while (
      end < line.length - 1 &&
      end - i < MOST_POINTS &&
      bend(between(line[end], line[end + 1]), heading) <= MAX_BEND &&
      staysClose(line, i, end + 1)
    ) {
      end++
    }
    return [from, line[end]]
  })
}

/** Reads from left to right, whichever way the street was drawn. */
function upright(angle: number): number {
  if (angle > Math.PI / 2) return angle - Math.PI
  return angle <= -Math.PI / 2 ? angle + Math.PI : angle
}

/** The longest straight stretch of a street with room for its whole name on the paper. */
function bestStretch({ name, major, lines }: PrintStreet, size: PrintSize): Stretch | null {
  const { width, height } = size
  const labelWidth = name.length * LABEL_SIZE * LETTER_WIDTH
  let best: Stretch | null = null
  for (const [from, to] of lines.flatMap(line => piecesOnPage(line, size)).flatMap(straightStretches)) {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1])
    if (length < labelWidth * MIN_STRETCH_SHARE || length <= (best?.length ?? 0)) continue
    const turn = upright(between(from, to))
    const x = (from[0] + to[0]) / 2
    const y = (from[1] + to[1]) / 2
    const reachX = (labelWidth / 2) * Math.abs(Math.cos(turn)) + LABEL_MARGIN
    const reachY = (labelWidth / 2) * Math.abs(Math.sin(turn)) + LABEL_MARGIN
    if (x < reachX || x > width - reachX || y < reachY || y > height - CREDITS_HEIGHT - reachY) continue
    best = { name, major, length, turn, angle: (turn * 180) / Math.PI, x, y, width: labelWidth }
  }
  return best
}

function pointsUnder({ x, y, turn, width }: Stretch): PagePoint[] {
  const steps = Math.ceil(width / LABEL_STEP)
  return Array.from({ length: steps + 1 }, (_, i) => {
    const along = (i / steps - 0.5) * width
    return [x + Math.cos(turn) * along, y + Math.sin(turn) * along]
  })
}

/** One name per street, the main ones first, none over another. */
export function placeLabels(streets: PrintStreet[], size: PrintSize): PrintLabel[] {
  const taken: PagePoint[] = []
  return streets
    .map(street => bestStretch(street, size))
    .filter(stretch => stretch != null)
    .sort((a, b) => Number(b.major) - Number(a.major) || b.length - a.length)
    .filter(stretch => {
      const points = pointsUnder(stretch)
      if (points.some(([x, y]) => taken.some(([tx, ty]) => Math.hypot(x - tx, y - ty) < LABEL_GAP))) return false
      taken.push(...points)
      return true
    })
    .map(({ name, x, y, angle }) => ({ name, x, y, angle }))
}
