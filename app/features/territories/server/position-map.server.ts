import type { VectorTile, VectorTileFeature } from '@mapbox/vector-tile'
import {
  type MapReach,
  type Place,
  type PlaceRank,
  POSITION_FRAME,
  type PositionMap,
  type PositionShape,
  placeNames,
  reachOf,
  type TerritoryPosition,
  thinned,
} from '~/features/territories/model/position-map'
import {
  type PagePoint,
  type PrintFrame,
  type PrintSize,
  pathOf,
  segmentOnPage,
  zoneOnPage,
} from '~/features/territories/model/print-map'
import { inTime, openTiles, printableName, readTiles, type Tiles } from '~/features/territories/server/print-map.server'
import logger from '~/shared/infra/logger.server'
import { getMapTiles } from '~/shared/infra/map-tiles.server'
import { pointInPolygon } from '~/shared/utils/point-in-polygon.server'

const [POINT, POLYGON] = [1, 3]
const GREEN = /^(park|forest|wood|cemetery|nature_reserve|national_park|golf_course)$/
const DISTRICTS: ReadonlySet<unknown> = new Set(['neighbourhood', 'macrohood'])
const TOWNS: ReadonlySet<unknown> = new Set(['city', 'town', 'village'])
const MAIN_ROADS: ReadonlySet<unknown> = new Set(['trunk', 'primary'])
/** About 20,000 people, on the base map's scale. */
const CITY_POPULATION = 7

function roadShape({ kind, kind_detail: detail, is_tunnel }: VectorTileFeature['properties']): PositionShape | null {
  if (is_tunnel) return null
  if (kind === 'highway') return 'motorway'
  if (kind === 'major_road' || kind === 'medium_road') return MAIN_ROADS.has(detail) ? 'mainRoad' : 'road'
  // People live on these, though the base map files them with the footpaths.
  if (detail === 'living_street' || detail === 'pedestrian') return 'street'
  if (kind === 'minor_road') return detail === 'service' ? null : 'street'
  return kind === 'rail' ? 'rail' : null
}

function shapeOf(layer: string, { type, properties }: VectorTileFeature, reach: MapReach): PositionShape | null {
  if (layer === 'roads') {
    const shape = roadShape(properties)
    return reach === 'region' && shape === 'street' ? null : shape
  }
  // The limits of every village would cover a region's map.
  if (layer === 'boundaries') return reach === 'region' ? null : 'boundary'
  if (layer === 'water') {
    if (type === POLYGON) return 'water'
    return type !== POINT && properties.kind === 'river' ? 'river' : null
  }
  return type === POLYGON && GREEN.test(String(properties.kind)) ? 'park' : null
}

function rankOf({ kind, kind_detail: detail, population_rank }: VectorTileFeature['properties']): PlaceRank | null {
  if (kind === 'locality' && TOWNS.has(detail)) return Number(population_rank) >= CITY_POPULATION ? 'city' : 'town'
  return kind === 'locality' || DISTRICTS.has(kind) ? 'district' : null
}

const LAYERS = ['landuse', 'water', 'roads', 'boundaries']

/** A lawn or a crossroads is a « locality » too, and rated above the quarters people live in. */
const populationOf = ({ kind_detail: detail, population_rank }: VectorTileFeature['properties']) =>
  detail === 'locality' ? 0 : Number(population_rank ?? 0)

/** Whether a tile shows any of a shape, or a place given as a shape of one point. */
function showsPart(frame: PrintFrame, [column, row]: [number, number], shape: PagePoint[]): boolean {
  const side = 2 ** frame.zoom
  const [left, top] = frame.toPage(column / side, row / side)
  const [right, bottom] = frame.toPage((column + 1) / side, (row + 1) / side)
  const box = { width: right - left, height: bottom - top }
  const fromTile = shape.map(([x, y]): PagePoint => [x - left, y - top])
  return (
    fromTile.some((point, i) => segmentOnPage(point, fromTile[(i + 1) % fromTile.length], box) != null) ||
    pointInPolygon([0, 0], fromTile)
  )
}

function* featuresOf(tile: VectorTile, name: string) {
  const layer = tile.layers[name]
  for (let i = 0; i < (layer?.length ?? 0); i++) yield layer.feature(i)
}

type ToPage = PrintFrame['toPage']

const linesOf = (feature: VectorTileFeature, toPage: ToPage) =>
  feature.loadGeometry().map(line => line.map(({ x, y }): PagePoint => toPage(x / feature.extent, y / feature.extent)))

/** Paints the tiles of a frame, one at a time, and collects the places they name. */
function createPainter(frame: PrintFrame, reach: MapReach, language: string) {
  const places: Place[] = []
  const shapes: PositionMap['shapes'] = {
    park: '',
    water: '',
    river: '',
    street: '',
    rail: '',
    boundary: '',
    road: '',
    mainRoad: '',
    motorway: '',
  }
  const side = 2 ** frame.zoom

  const paint = (tile: VectorTile, column: number, row: number) => {
    const toPage: ToPage = (x, y) => frame.toPage((column + x) / side, (row + y) / side)
    for (const name of LAYERS) {
      for (const feature of featuresOf(tile, name)) {
        const shape = shapeOf(name, feature, reach)
        if (shape == null) continue
        const lines = linesOf(feature, toPage)
          .map(thinned)
          .filter(line => line != null)
        shapes[shape] += pathOf(lines, frame, { closed: feature.type === POLYGON })
      }
    }
    for (const feature of featuresOf(tile, 'places')) {
      const rank = rankOf(feature.properties)
      const name = printableName(feature.properties, language)
      if (rank == null || name == null) continue
      const [[at]] = linesOf(feature, toPage)
      places.push({ name, rank, at, population: populationOf(feature.properties) })
    }
  }
  return { paint, shapes, places }
}

/**
 * The last page of a card, drawn from the instance's own base map: the congregation's zones or boundary, and where the
 * territory is. Where the map file ends, the paper stays plain, as the screen does, and the logs say what is missing.
 * Null when there is no base map, and, with a warning in the logs, when it can't be read or holds nothing of the page:
 * the card then ends without it. Reads tiles, maybe from afar: keep it out of a database scope.
 */
export async function drawPositionMap(
  { marker, areas }: TerritoryPosition,
  size: PrintSize,
  locale: string,
  store: Tiles | null = getMapTiles(),
): Promise<PositionMap | null> {
  if (store == null) return null
  try {
    const shown = [...areas.flatMap(({ points }) => points), ...(marker == null ? [] : [marker])]
    const { frame, tiles } = await inTime(readTiles(store, shown, size, POSITION_FRAME))
    const areasOnPage = areas.map(({ color, points }) => ({ color, line: zoneOnPage(frame, points) }))
    const markerOnPage = marker == null ? null : zoneOnPage(frame, [marker])[0]
    // A map file may be cut to the very shape of the congregation's territory: what lies beyond may be missing.
    const needed = [...areasOnPage.map(({ line }) => line), ...(markerOnPage == null ? [] : [[markerOnPage]])]
    const missing = tiles
      .filter(({ at, tile }) => tile == null && needed.some(shape => showsPart(frame, at, shape)))
      .map(({ at }) => at.join('/'))
    if (missing.length > 0) {
      logger.warn(
        "Map tiles: the base map does not cover all of a congregation's zones or boundary, the last page of its cards is blank there",
        { tag: 'map-tiles', zoom: frame.zoom, missing },
      )
    }

    const reach = reachOf(frame.zoom)
    const { paint, shapes, places } = createPainter(frame, reach, locale.split('-')[0])
    for await (const { at, tile } of openTiles(tiles)) paint(tile, ...at)

    if (places.length === 0 && Object.values(shapes).every(path => path === '')) {
      throw new Error('The base map shows nothing here')
    }
    return {
      ...size,
      shapes,
      areas: areasOnPage.map(({ color, line }) => ({ color, path: pathOf([line], size, { closed: true }) })),
      marker: markerOnPage,
      names: placeNames(places, size, markerOnPage),
      reach,
    }
  } catch (error) {
    logger.warn("Map tiles: the map of the congregation's territory could not be drawn, the card ends without it", {
      tag: 'map-tiles',
      error,
    })
    return null
  }
}
