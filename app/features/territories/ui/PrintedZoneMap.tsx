import { ClipPath, Defs, G, Path, Rect, Svg, Text } from '@react-pdf/renderer'
import { hexColors } from '@unitae/tokens'
import { MAP_ATTRIBUTION } from '@unitae/tokens/map-style'

import { CREDITS_HEIGHT, LABEL_SIZE, type PrintMap } from '~/features/territories/model/print-map'
import { PDF_FONT_FAMILY } from '~/shared/ui/pdf-fonts'

const colors = hexColors.light
const CREDITS = MAP_ATTRIBUTION.map(({ label }) => label).join(' · ')
const CREDITS_WIDTH = 104
const BUILDING = { fill: colors['map-building'] }
const line = (stroke: string, strokeWidth: number) => ({ stroke, strokeWidth, fill: 'none' })

/**
 * The map of a zone on its territory's card, in the base map's light colours, with stronger street borders for paper.
 * The zone goes over the streets, and their names over the zone.
 */
export function PrintedZoneMap({ map }: { map: PrintMap }) {
  const { width, height, shapes, strokeScale: wide } = map
  const frame = { x: 0, y: 0, width, height }
  // The streets' borders first, then the streets: where two meet, no border crosses.
  const layers = [
    { d: shapes.park, paint: { fill: colors['map-park'] } },
    { d: shapes.water, paint: { fill: colors['map-water'] } },
    { d: shapes.building, paint: BUILDING },
    { d: shapes.path, paint: line(colors['map-road'], 0.9 * wide) },
    { d: shapes.rail, paint: line(colors['map-rail'], 0.7) },
    { d: shapes.minorRoad, paint: line(colors['map-road-casing'], 4.2 * wide) },
    { d: shapes.majorRoad, paint: line(colors['map-rail'], 6.2 * wide) },
    { d: shapes.minorRoad, paint: line(colors['map-road'], 3.4 * wide) },
    { d: shapes.majorRoad, paint: line(colors['map-road'], 5.2 * wide) },
  ]

  return (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <Defs>
        <ClipPath id="zone-map">
          <Rect {...frame} />
        </ClipPath>
      </Defs>
      <G clipPath="url(#zone-map)">
        <Rect {...frame} fill={colors['map-ground']} />
        {/* biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, never reordered */}
        {layers.map(({ d, paint }, i) => (d === '' ? null : <Path key={i} d={d} {...paint} />))}
        <Path
          d={map.zone}
          fill={colors.accent}
          fillOpacity={0.13}
          stroke={colors.accent}
          strokeWidth={2}
          strokeLinejoin="round"
        />
      </G>
      {/* Out of the clipped group: react-pdf clips its children again once turned, cutting the steep names. */}
      <G>
        {map.labels.map(({ name, x, y, angle }) => (
          <G key={name} transform={`rotate(${angle.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})`}>
            <Text
              x={x}
              y={y + LABEL_SIZE / 3}
              textAnchor="middle"
              style={{ fontFamily: PDF_FONT_FAMILY, fontSize: LABEL_SIZE }}
              fill={colors['fg-muted']}
            >
              {name}
            </Text>
          </G>
        ))}
        <Rect
          x={width - CREDITS_WIDTH}
          y={height - CREDITS_HEIGHT}
          width={CREDITS_WIDTH}
          height={CREDITS_HEIGHT}
          fill="#ffffff"
          fillOpacity={0.85}
        />
        <Text
          x={width - 3}
          y={height - 3.2}
          textAnchor="end"
          style={{ fontFamily: PDF_FONT_FAMILY, fontSize: 6 }}
          fill={colors['fg-muted']}
        >
          {CREDITS}
        </Text>
      </G>
    </Svg>
  )
}
