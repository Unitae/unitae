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
import logger from '~/shared/infra/logger.server'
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

/** The tiles around two points, as [x, y]; null when they are too many: far north, they are small. */
function tilesAround(from: ZonePoint, to: ZonePoint): [number, number][] | null {
  const margin = Math.max(MIN_MARGIN_METRES, metresBetween(from, to) / 2) / METRES_PER_DEGREE
  const lngMargin = margin / Math.cos((((from.lat + to.lat) / 2) * Math.PI) / 180)
  const firstColumn = Math.floor(columnOf(Math.min(from.lng, to.lng) - lngMargin))
  const lastColumn = Math.floor(columnOf(Math.max(from.lng, to.lng) + lngMargin))
  const firstRow = Math.floor(rowOf(Math.max(from.lat, to.lat) + margin))
  const lastRow = Math.floor(rowOf(Math.min(from.lat, to.lat) - margin))
  if (!((lastColumn - firstColumn + 1) * (lastRow - firstRow + 1) <= MOST_TILES)) return null
  const tiles: [number, number][] = []
  for (let y = firstRow; y <= lastRow; y++) for (let x = firstColumn; x <= lastColumn; x++) tiles.push([x, y])
  return tiles
}

type Tiles = Pick<TileStore, 'tile' | 'maxZoom'>

/** The roads of each tile, null for one the base map lacks; null when it stops before the zoom of the small streets. */
async function readRoads(store: Tiles, around: [number, number][]) {
  const maxZoom = await store.maxZoom()
  if (maxZoom < ROADS_ZOOM) {
    logger.warn('Map tiles: the base map stops before the zoom that holds the small streets, no edge can follow one', {
      tag: 'map-tiles',
      maxZoom,
    })
    return null
  }
  return Promise.all(
    around.map(async ([x, y]) => {
      const tile = await store.tile(ROADS_ZOOM, x, y)
      return {
        at: [x, y],
        roads: tile == null ? null : roadsOf(new VectorTile(new PbfReader(await unzip(tile.data))), x, y),
      }
    }),
  )
}

/**
 * The way along the roads between two points of a zone, from the instance's own base map. Throws when it can't be read;
 * null without one, or when it does not cover the place or stops before the zoom that holds the small streets. Reads
 * tiles, maybe from afar: keep it out of a database scope.
 */
export async function findRoadPath(
  from: ZonePoint,
  to: ZonePoint,
  store: Tiles | null = getMapTiles(),
): Promise<RoadAnswer | null> {
  const around = metresBetween(from, to) > MAX_ROAD_SPAN_METRES ? null : tilesAround(from, to)
  if (around == null) return { found: false, why: 'too-far' }
  if (store == null) return null
  const tiles = await inTime(readRoads(store, around))
  if (tiles == null) return null
  const path = followRoads(
    tiles.flatMap(tile => tile.roads ?? []),
    from,
    to,
  )
  if (path != null) return { found: true, path }
  const missing = tiles.filter(tile => tile.roads == null)
  if (missing.length > 0) {
    logger.warn('Map tiles: the base map does not cover the whole area around the edge of a zone', {
      tag: 'map-tiles',
      zoom: ROADS_ZOOM,
      missing: missing.map(({ at }) => at.join('/')),
    })
  }
  // Nothing was read: that says nothing of the roads there.
  return missing.length === tiles.length ? null : { found: false, why: 'no-road' }
}
