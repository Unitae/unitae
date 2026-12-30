import { Rect, Text } from '@react-pdf/renderer'
import { hexColors } from '@unitae/tokens'
import { MAP_ATTRIBUTION } from '@unitae/tokens/map-style'

import { CREDITS_HEIGHT, CREDITS_WIDTH, type PrintSize } from '~/features/territories/model/print-map'
import { PDF_FONT_FAMILY } from '~/shared/ui/pdf-fonts'

const CREDITS = MAP_ATTRIBUTION.map(({ label }) => label).join(' · ')

/** Who made the map, in the bottom corner of every printed one. Goes inside its drawing. */
export function PrintedMapCredits({ width, height }: PrintSize) {
  return (
    <>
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
        fill={hexColors.light['fg-muted']}
      >
        {CREDITS}
      </Text>
    </>
  )
}
