import { Circle, ClipPath, Defs, G, Path, Rect, Svg, Text } from '@react-pdf/renderer'
import {
  MARKER_HEIGHT,
  type MapReach,
  type PlaceRank,
  type PositionMap,
} from '~/features/territories/model/position-map'
import { PrintedMapCredits } from '~/features/territories/ui/PrintedMapCredits'
import { PDF_FONT_FAMILY } from '~/shared/ui/pdf-fonts'

// The base map in greys only: on this page, the congregation's zones and the marker are the colour.
const GROUND = '#f1f1f1'
const PARK = '#e4e4e4'
const WATER = '#d3d6d9'
const ROAD = '#ffffff'
const CASING = '#cfcfcf'
const MOTORWAY = '#b9b9b9'
const RAIL = '#cccccc'
const BOUNDARY = '#999999'
const AREA = '#4b5563'
const MARKER = { fill: '#e6b32f', stroke: '#7a5a0c' }

const NAMES: Record<PlaceRank, { color: string; fontWeight: 'normal' | 'bold' }> = {
  city: { color: '#3f4650', fontWeight: 'bold' },
  town: { color: '#3f4650', fontWeight: 'normal' },
  district: { color: '#5f6872', fontWeight: 'normal' },
}

/** How wide each road is drawn, with its border and inside it. A town has too many streets to border them. */
const ROADS = {
  region: {
    street: { border: 0, inside: 0 },
    road: { border: 0.7, inside: 0.4 },
    mainRoad: { border: 1.9, inside: 1.3 },
    motorway: 2.1,
  },
  town: {
    street: { border: 0, inside: 0.8 },
    road: { border: 2, inside: 1.3 },
    mainRoad: { border: 3, inside: 2.1 },
    motorway: 3.4,
  },
  district: {
    street: { border: 1.9, inside: 1.3 },
    road: { border: 3.2, inside: 2.4 },
    mainRoad: { border: 4.2, inside: 3.2 },
    motorway: 4.4,
  },
} satisfies Record<MapReach, unknown>

const line = (stroke: string, strokeWidth: number, strokeDasharray?: string) => ({
  stroke,
  strokeWidth,
  strokeDasharray,
  fill: 'none',
})

/** Drawn 32 points high; its tip is at the bottom. */
const MARKER_PATH = 'M11.5 32C11.5 32 23 19.5 23 11.5A11.5 11.5 0 1 0 0 11.5C0 19.5 11.5 32 11.5 32Z'

function Marker({ x, y, height }: { x: number; y: number; height: number }) {
  const scale = height / 32
  return (
    <G transform={`translate(${(x - 11.5 * scale).toFixed(2)} ${(y - height).toFixed(2)}) scale(${scale})`}>
      <Path d={MARKER_PATH} {...MARKER} strokeWidth={1.6} />
      <Circle cx={11.5} cy={11.5} r={4} fill={MARKER.stroke} />
    </G>
  )
}

/** The marker beside the words that explain it. */
export function PositionMarkerKey() {
  return (
    <Svg width={16} height={21} viewBox="-1 -1 16 21">
      <Marker x={7} y={19} height={19} />
    </Svg>
  )
}

/** Where a territory is in the congregation's, on the last page of its card. */
export function PrintedPositionMap({ map }: { map: PositionMap }) {
  const { width, height, shapes, reach } = map
  const frame = { x: 0, y: 0, width, height }
  const wide = ROADS[reach]
  const layers = [
    { d: shapes.park, paint: { fill: PARK } },
    { d: shapes.water, paint: { fill: WATER } },
    { d: shapes.river, paint: line(WATER, 1.2) },
    { d: shapes.rail, paint: line(RAIL, 0.6) },
    { d: shapes.boundary, paint: line(BOUNDARY, 0.5, '2 2') },
    { d: wide.street.border > 0 ? shapes.street : '', paint: line(CASING, wide.street.border) },
    { d: shapes.road, paint: line(CASING, wide.road.border) },
    { d: shapes.mainRoad, paint: line(CASING, wide.mainRoad.border) },
    { d: shapes.street, paint: line(ROAD, wide.street.inside) },
    { d: shapes.road, paint: line(ROAD, wide.road.inside) },
    { d: shapes.mainRoad, paint: line(ROAD, wide.mainRoad.inside) },
    { d: shapes.motorway, paint: line(MOTORWAY, wide.motorway) },
  ]

  return (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <Defs>
        <ClipPath id="position-map">
          <Rect {...frame} />
        </ClipPath>
      </Defs>
      <G clipPath="url(#position-map)">
        <Rect {...frame} fill={GROUND} />
        {/* biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, never reordered */}
        {layers.map(({ d, paint }, i) => (d === '' ? null : <Path key={i} d={d} {...paint} />))}
        {map.areas.map(({ color, path }, i) => (
          <Path
            // biome-ignore lint/suspicious/noArrayIndexKey: never reordered, and two zones may have the same outline
            key={i}
            d={path}
            fill={color ?? AREA}
            fillOpacity={color == null ? 0.1 : 0.32}
            stroke={color ?? AREA}
            strokeWidth={color == null ? 1.5 : 1.2}
            strokeLinejoin="round"
          />
        ))}
      </G>
      <G>
        {map.names.map(({ name, x, y, size, rank }) => (
          <Text
            key={name}
            x={x}
            y={y + size / 3}
            textAnchor="middle"
            style={{ fontFamily: PDF_FONT_FAMILY, fontSize: size, fontWeight: NAMES[rank].fontWeight }}
            fill={NAMES[rank].color}
          >
            {name}
          </Text>
        ))}
        {map.marker != null && <Marker x={map.marker[0]} y={map.marker[1]} height={MARKER_HEIGHT} />}
        <PrintedMapCredits {...map} />
      </G>
    </Svg>
  )
}
