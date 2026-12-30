import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import {
  type FrameOptions,
  type PagePoint,
  type PrintFrame,
  type PrintMap,
  type PrintShape,
  type PrintSize,
  type PrintStreet,
  pathOf,
  placeLabels,
  printFrame,
  zoneOnPage,
} from '~/features/territories/model/print-map'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import logger from '~/shared/infra/logger.server'
import { getMapTiles, type TileStore } from '~/shared/infra/map-tiles.server'

const unzip = promisify(gunzip)

const POLYGON = 3
/** Parks, woods and other green ground, by the names the base map gives them. */
const GREEN =
  /^(park|garden|forest|wood|grass|grassland|cemetery|pitch|playground|golf_course|nature_reserve|national_park)$/
const NAMED_ROADS: ReadonlySet<PrintShape> = new Set(['minorRoad', 'majorRoad'])
/** The scripts and signs the card's font covers, give or take rare letters; others print as wrong ones. */
const PRINTABLE = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Inherited}\p{P}\p{Z}\d°№+´`ʼ]+$/u
/**
 * A base map kept far away may never answer: neither the printed card nor the search for a road waits longer. The zone
 * editor's own limit (use-road-edge.ts) stays above this one.
 */
const READING_TIME_MS = 8000

export function roadShape({
  kind,
  kind_detail: detail,
  is_tunnel,
}: VectorTileFeature['properties']): PrintShape | null {
  // People live on these, though the base map files them with the footpaths.
  if (detail === 'living_street' || detail === 'pedestrian') return 'minorRoad'
  if (kind === 'highway' || kind === 'major_road' || kind === 'medium_road') {
    // A main road's tunnel runs under the houses, as an underground line does. A smaller street's is a passage one walks through.
    return is_tunnel ? null : 'majorRoad'
  }
  if (kind === 'minor_road') return detail === 'service' ? 'path' : 'minorRoad'
  if (kind === 'rail') return is_tunnel ? null : 'rail'
  return kind === 'path' || kind === 'other' ? 'path' : null
}

function shapeOf(layer: string, feature: VectorTileFeature): PrintShape | null {
  if (layer === 'roads') return roadShape(feature.properties)
  if (feature.type !== POLYGON) return null
  if (layer === 'landuse') return GREEN.test(String(feature.properties.kind)) ? 'park' : null
  return layer === 'water' ? 'water' : 'building'
}

/** What a place or a street is called in a language, or there; null when the card's font can't write it. */
export function printableName(properties: VectorTileFeature['properties'], language: string): string | null {
  const name = properties[`name:${language}`] ?? properties.name
  return typeof name === 'string' && PRINTABLE.test(name) ? name : null
}

/** Paints the tiles of a frame, one at a time, and collects their street names. */
function createPainter(frame: PrintFrame, language: string) {
  const shapes: Record<PrintShape, string> = {
    park: '',
    water: '',
    building: '',
    path: '',
    rail: '',
    minorRoad: '',
    majorRoad: '',
  }
  const streets = new Map<string, PrintStreet>()
  const layers = ['landuse', 'water', 'roads', ...(frame.showsBuildings ? ['buildings'] : [])]
  const side = 2 ** frame.zoom

  const collectName = (properties: VectorTileFeature['properties'], shape: PrintShape, lines: PagePoint[][]) => {
    const name = printableName(properties, language)
    if (name == null) return
    const street = streets.get(name) ?? { name, major: false, lines: [] }
    street.major ||= shape === 'majorRoad'
    street.lines.push(...lines)
    streets.set(name, street)
  }

  const paint = (tile: VectorTile, column: number, row: number) => {
    for (const name of layers) {
      const layer = tile.layers[name]
      for (let i = 0; i < (layer?.length ?? 0); i++) {
        const feature = layer.feature(i)
        const shape = shapeOf(name, feature)
        if (shape == null) continue
        const lines = feature
          .loadGeometry()
          .map(line =>
            line.map(
              ({ x, y }): PagePoint =>
                frame.toPage((column + x / feature.extent) / side, (row + y / feature.extent) / side),
            ),
          )
        shapes[shape] += pathOf(lines, frame, { closed: name !== 'roads' })
        if (NAMED_ROADS.has(shape)) collectName(feature.properties, shape, lines)
      }
    }
  }
  return { paint, shapes, streets }
}

export type Tiles = Pick<TileStore, 'tile' | 'maxZoom'>
type TilesRead = Awaited<ReturnType<typeof readTiles>>['tiles']

export async function readTiles(store: Tiles, zone: ZonePoint[], size: PrintSize, options?: FrameOptions) {
  const frame = printFrame(zone, size, await store.maxZoom(), options)
  const tiles = await Promise.all(
    frame.tiles.map(async ({ at, underZone }) => ({ at, underZone, tile: await store.tile(frame.zoom, ...at) })),
  )
  return { frame, tiles }
}

/** The tiles the base map lacks where the zone is, as « x/y ». */
export const missingUnder = (tiles: TilesRead) =>
  tiles.filter(({ tile, underZone }) => underZone && tile == null).map(({ at }) => at.join('/'))

export async function* openTiles(tiles: TilesRead) {
  for (const { at, tile } of tiles) {
    if (tile != null) yield { at, tile: new VectorTile(new PbfReader(await unzip(tile.data))) }
  }
}

export async function inTime<T>(reading: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The base map did not answer in time')), READING_TIME_MS)
  })
  try {
    return await Promise.race([reading, tooLate])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The printed map of a zone, drawn from the instance's own base map. Null when there is none, and, with a warning in
 * the logs, when it can't be read or doesn't cover the zone: the card then prints its list. Reads tiles, maybe from
 * afar: keep it out of a database scope.
 */
export async function drawZoneMap(
  zone: ZonePoint[],
  size: PrintSize,
  locale: string,
  store: Tiles | null = getMapTiles(),
): Promise<PrintMap | null> {
  if (store == null) return null
  try {
    const { frame, tiles } = await inTime(readTiles(store, zone, size))
    const missing = missingUnder(tiles)
    if (missing.length > 0) {
      logger.warn(
        'Map tiles: the base map does not cover the whole area of a territory zone, its card prints its list',
        {
          tag: 'map-tiles',
          zoom: frame.zoom,
          missing,
        },
      )
      return null
    }

    const { paint, shapes, streets } = createPainter(frame, locale.split('-')[0])
    for await (const { at, tile } of openTiles(tiles)) paint(tile, ...at)
    if (Object.values(shapes).every(path => path === '')) throw new Error('The base map shows nothing here')
    return {
      ...size,
      shapes,
      labels: placeLabels([...streets.values()], size),
      zone: pathOf([zoneOnPage(frame, zone)], size, { closed: true }),
      strokeScale: frame.strokeScale,
    }
  } catch (error) {
    logger.warn('Map tiles: the map of a territory card could not be drawn, the card prints its list', {
      tag: 'map-tiles',
      error,
    })
    return null
  }
}
