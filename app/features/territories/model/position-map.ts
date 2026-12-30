import type { CardOverlay } from '~/features/territories/model/card-overlay'
import {
  CREDITS_HEIGHT,
  CREDITS_WIDTH,
  type FrameOptions,
  LETTER_WIDTH,
  type PagePoint,
  type PrintSize,
} from '~/features/territories/model/print-map'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import type { Entrance } from '~/shared/types/entrance'

// The last page of a territory's card: where the territory is in the congregation's. Lengths are in points. Free of
// server code.

/** What the map paints, from the ground up; each is one SVG path, empty when there is nothing of it. */
export const POSITION_SHAPES = [
  'park',
  'water',
  'river',
  'street',
  'rail',
  'boundary',
  'road',
  'mainRoad',
  'motorway',
] as const
export type PositionShape = (typeof POSITION_SHAPES)[number]

interface PlaceName {
  name: string
  x: number
  y: number
  size: number
  rank: PlaceRank
}

/** How much the paper shows: the roads of a region are drawn thin, without its streets; those of a district, wide. */
export type MapReach = 'region' | 'town' | 'district'
const TOWN_ZOOM = 12
const DISTRICT_ZOOM = 14

export function reachOf(zoom: number): MapReach {
  if (zoom < TOWN_ZOOM) return 'region'
  return zoom < DISTRICT_ZOOM ? 'town' : 'district'
}

export interface PositionMap extends PrintSize {
  shapes: Record<PositionShape, string>
  /** The congregation's zones, or its boundary, which has no colour of its own. */
  areas: { color: string | null; path: string }[]
  /** Null when the territory has no address yet, or none that is placed. */
  marker: PagePoint | null
  names: PlaceName[]
  reach: MapReach
}

/** What the page has to show. */
export interface TerritoryPosition {
  marker: ZonePoint | null
  areas: { color: string | null; points: ZonePoint[] }[]
}

/** A place alone is shown with its neighbourhood, and no name of a street is written. */
export const POSITION_FRAME = { closestZoom: 14, namesStreets: false } satisfies FrameOptions

/** The zones the congregation drew; without any, its boundary: drawing both would thicken every line. */
export function territoryPosition(
  marker: ZonePoint | null,
  overlays: CardOverlay[],
  perimeter: ZonePoint[] | null,
): TerritoryPosition | null {
  const zones = overlays.map(({ color, paths }) => ({ color, points: paths }))
  const boundary = perimeter != null && perimeter.length >= 3 ? [{ color: null, points: perimeter }] : []
  const areas = zones.length > 0 ? zones : boundary
  return marker == null && areas.length === 0 ? null : { marker, areas }
}

/** Where a territory made of entrances is: at the first address that is placed. */
export function firstPlace(entrances: Pick<Entrance, 'buildings'>[]): ZonePoint | null {
  for (const { latitude, longitude } of entrances.flatMap(({ buildings }) => buildings)) {
    if (latitude != null && longitude != null) return { lat: latitude, lng: longitude }
  }
  return null
}

const SMALLEST_SHAPE = 1.2
const CLOSEST_POINTS = 0.4

/** A line without what the paper can't show: a region's map would weigh megabytes. Null when nothing is left. */
export function thinned(line: PagePoint[]): PagePoint[] | null {
  const xs = line.map(([x]) => x)
  const ys = line.map(([, y]) => y)
  if (Math.max(...xs) - Math.min(...xs) < SMALLEST_SHAPE && Math.max(...ys) - Math.min(...ys) < SMALLEST_SHAPE) {
    return null
  }
  let last = line[0]
  return line.filter((point, i) => {
    const kept = i === 0 || i === line.length - 1 || Math.hypot(point[0] - last[0], point[1] - last[1]) > CLOSEST_POINTS
    if (kept) last = point
    return kept
  })
}

/** The most important first. */
const RANKS = ['city', 'town', 'district'] as const
export type PlaceRank = (typeof RANKS)[number]

/** A place the base map names, before knowing whether there is room for it. */
export interface Place {
  name: string
  at: PagePoint
  rank: PlaceRank
  /** The larger, the more people live there. */
  population: number
}

const NAME_SIZE: Record<PlaceRank, number> = { city: 9, town: 7.2, district: 6.6 }
const MOST_NAMES = 16
const NAME_MARGIN = { x: 4, y: 3 }
export const MARKER_HEIGHT = 22

type Box = [left: number, top: number, right: number, bottom: number]
const overlap = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

/** The names there is room for, the largest places first: whole, none over another, the marker or the credits. */
export function placeNames(places: Place[], { width, height }: PrintSize, marker: PagePoint | null): PlaceName[] {
  const taken: Box[] = [[width - CREDITS_WIDTH, height - CREDITS_HEIGHT, width, height]]
  if (marker != null) {
    const [x, y] = marker
    taken.push([x - MARKER_HEIGHT / 2, y - MARKER_HEIGHT - 2, x + MARKER_HEIGHT / 2, y + 2])
  }
  const written = new Map<string, PlaceName>()
  const inOrder = [...places].sort(
    (a, b) => RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank) || b.population - a.population,
  )
  for (const { name, at, rank } of inOrder) {
    if (written.size === MOST_NAMES) break
    const [x, y] = at
    const size = NAME_SIZE[rank]
    const reachX = (name.length * size * LETTER_WIDTH) / 2 + NAME_MARGIN.x
    const reachY = size / 2 + NAME_MARGIN.y
    const box: Box = [x - reachX, y - reachY, x + reachX, y + reachY]
    const whole = box[0] >= 0 && box[1] >= 0 && box[2] <= width && box[3] <= height
    if (!whole || written.has(name) || taken.some(other => overlap(box, other))) continue
    taken.push(box)
    written.set(name, { name, x, y, size, rank })
  }
  return [...written.values()]
}
