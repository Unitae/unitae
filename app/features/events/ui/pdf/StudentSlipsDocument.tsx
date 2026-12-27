import { Document, Line, Page, StyleSheet, Svg, View } from '@react-pdf/renderer'
import type { StudentSlip } from '~/features/events/model/student-slip'
import { PdfDemoMark } from '~/shared/ui/pdf-demo-mark'
import { SLIP_HEIGHT, SLIP_WIDTH, StudentSlipCard } from './StudentSlipDocument'

const A4 = { width: 595.28, height: 841.89 }

// At the form's own size, two by two is what an A4 sheet holds. The slips touch: one cut frees two.
const COLUMNS = 2
const ROWS = 2
export const SLIPS_PER_PAGE = COLUMNS * ROWS
const LEFT = (A4.width - COLUMNS * SLIP_WIDTH) / 2
const TOP = (A4.height - ROWS * SLIP_HEIGHT) / 2

// A drawing as tall as the page spills onto a blank one: this one stops a point short of the edges.
const DRAWN = { width: A4.width - 1, height: A4.height - 1 }

const places = Array.from({ length: SLIPS_PER_PAGE }, (_, index) => ({
  left: LEFT + (index % COLUMNS) * SLIP_WIDTH,
  top: TOP + Math.floor(index / COLUMNS) * SLIP_HEIGHT,
}))
const verticalCuts = Array.from({ length: COLUMNS + 1 }, (_, index) => LEFT + index * SLIP_WIDTH)
const horizontalCuts = Array.from({ length: ROWS + 1 }, (_, index) => TOP + index * SLIP_HEIGHT)

/** S-89 slips on A4 sheets, four to a sheet and in the order given, with the lines to cut them along. */
export function StudentSlipsDocument({ slips }: { slips: readonly StudentSlip[] }) {
  const sheets = Array.from({ length: Math.ceil(slips.length / SLIPS_PER_PAGE) }, (_, index) =>
    slips.slice(index * SLIPS_PER_PAGE, (index + 1) * SLIPS_PER_PAGE),
  )
  return (
    <Document>
      {sheets.map((sheet, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a printed sheet is its place in the PDF
        <Page key={index} size="A4">
          <Svg style={styles.cuts} viewBox={`0 0 ${DRAWN.width} ${DRAWN.height}`}>
            {verticalCuts.map(x => (
              <Line key={`x${x}`} x1={x} x2={x} y1={0} y2={DRAWN.height} {...CUT} />
            ))}
            {horizontalCuts.map(y => (
              <Line key={`y${y}`} x1={0} x2={DRAWN.width} y1={y} y2={y} {...CUT} />
            ))}
          </Svg>
          {sheet.map((slip, place) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a slip is its place on the sheet
            <View key={place} style={[styles.slip, places[place] ?? {}]}>
              <StudentSlipCard slip={slip} />
            </View>
          ))}
          <PdfDemoMark />
        </Page>
      ))}
    </Document>
  )
}

const CUT = { stroke: '#8a919c', strokeWidth: 0.6, strokeDasharray: '4 3' }

const styles = StyleSheet.create({
  slip: { position: 'absolute' },
  cuts: { position: 'absolute', top: 0, left: 0, ...DRAWN },
})
