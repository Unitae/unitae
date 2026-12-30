import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import {
  followRoads,
  MAX_ROAD_SPAN_METRES,
  metresBetween,
  type RoadSegment,
} from '~/features/territories/model/road-route'
import { METRES_PER_DEGREE, type ZonePoint } from '~/features/territories/model/territory-zone'
import type { RoadAnswer } from '~/features/territories/model/zone-road'
import { getMapTiles, type TileStore } from '~/shared/infra/map-tiles.server'
import { inTime, roadShape } from './print-map.server'

const unzip = promisify(gunzip)

/** The base map holds every road, down to the footpaths, from here. */
const ROADS_ZOOM = 15
/** Room around the two points for a road that swings out: half the distance between them, and at least this. */
const MIN_MARGIN_METRES = 150
/** Two points 2 km apart take some 25 tiles in France, 60 in Lapland. */
const MOST_TILES = 100
/** Indoors, or on a station's platform: not a way one draws a zone along. */
const NO_WAY = new Set(['corridor', 'platform'])

const columnOf = (lng: number) => ((lng + 180) / 360) * 2 ** ROADS_ZOOM
const rowOf = (lat: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** ROADS_ZOOM

/** Whether an edge may follow this road, and if so whether it is a street or a lesser way. */
function wayOf(properties: VectorTileFeature['properties']): 'street' | 'minor' | null {
  if (properties.is_tunnel || properties.kind === 'highway' || NO_WAY.has(String(properties.kind_detail))) return null
  const shape = roadShape(properties)
  if (shape == null || shape === 'rail') return null
  return shape === 'path' ? 'minor' : 'street'
}

type Corner = { x: number; y: number }

/** The part of a line within its tile: tiles repeat a little of their neighbours' roads. */
function withinTile(from: Corner, to: Corner, extent: number): [Corner, Corner] | null {
  let [start, end] = [0, 1]
  for (const [at, move] of [
    [from.x, to.x - from.x],
    [from.y, to.y - from.y],
  ]) {
    if (move === 0 && (at < 0 || at > extent)) return null
    if (move === 0) continue
    const [one, other] = [-at / move, (extent - at) / move]
    start = Math.max(start, Math.min(one, other))
    end = Math.min(end, Math.max(one, other))
  }
  if (!(start < end)) return null
  const place = (share: number) => ({ x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share })
  return [place(start), place(end)]
}

function roadsOf(tile: VectorTile, column: number, row: number): RoadSegment[] {
  const layer = tile.layers.roads
  if (layer == null) return []
  const side = 2 ** ROADS_ZOOM
  const segments: RoadSegment[] = []
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i)
    const way = wayOf(feature.properties)
    if (way == null) continue
    const onMap = ({ x, y }: Corner): ZonePoint => ({
      lng: ((column + x / feature.extent) / side) * 360 - 180,
      lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (row + y / feature.extent)) / side))) * 180) / Math.PI,
    })
    for (const line of feature.loadGeometry()) {
      for (let j = 1; j < line.length; j++) {
        const part = withinTile(line[j - 1], line[j], feature.extent)
        if (part != null) segments.push({ from: onMap(part[0]), to: onMap(part[1]), minor: way === 'minor' })
      }
    }
  }
  return segments
}

/** The tiles around two points, as [x, y]. */
function tilesAround(from: ZonePoint, to: ZonePoint): [number, number][] {
  const margin = Math.max(MIN_MARGIN_METRES, metresBetween(from, to) / 2) / METRES_PER_DEGREE
  const lngMargin = margin / Math.cos((((from.lat + to.lat) / 2) * Math.PI) / 180)
  const firstColumn = Math.floor(columnOf(Math.min(from.lng, to.lng) - lngMargin))
  const lastColumn = Math.floor(columnOf(Math.max(from.lng, to.lng) + lngMargin))
  const firstRow = Math.floor(rowOf(Math.max(from.lat, to.lat) + margin))
  const lastRow = Math.floor(rowOf(Math.min(from.lat, to.lat) - margin))
  // Near a pole, tiles are too small to read them all.
  if (!((lastColumn - firstColumn + 1) * (lastRow - firstRow + 1) <= MOST_TILES)) return []
  const tiles: [number, number][] = []
  for (let y = firstRow; y <= lastRow; y++) for (let x = firstColumn; x <= lastColumn; x++) tiles.push([x, y])
  return tiles
}

/**
 * The way along the roads between two points of a zone, from the instance's own base map. Throws when it can't be read;
 * null without one, or when it stops before the zoom that holds the small streets. Reads tiles, maybe from afar: keep
 * it out of a database scope.
 */
export async function findRoadPath(
  from: ZonePoint,
  to: ZonePoint,
  store: Pick<TileStore, 'tile' | 'maxZoom'> | null = getMapTiles(),
): Promise<RoadAnswer | null> {
  if (metresBetween(from, to) > MAX_ROAD_SPAN_METRES) return { found: false, why: 'too-far' }
  if (store == null) return null
  const roads = await inTime(
    (async () => {
      if ((await store.maxZoom()) < ROADS_ZOOM) return null
      const tiles = await Promise.all(
        tilesAround(from, to).map(async ([x, y]) => {
          const tile = await store.tile(ROADS_ZOOM, x, y)
          return tile == null ? [] : roadsOf(new VectorTile(new PbfReader(await unzip(tile.data))), x, y)
        }),
      )
      return tiles.flat()
    })(),
  )
  if (roads == null) return null
  const path = followRoads(roads, from, to)
  return path == null ? { found: false, why: 'no-road' } : { found: true, path }
}
