import { Document, StyleSheet, View } from '@react-pdf/renderer'
import type { BoardTypeface } from '~/features/display-board/model/board-appearance'
import {
  headLabelOf,
  headText,
  TABLE_CELL_LEFT,
  TABLE_CELL_PADDING,
  TABLE_HEAD_PADDING,
  TABLE_LINE_HEIGHT,
  TABLE_SEGMENT_GAP,
  TABLE_TEXT_GAP,
  TABLE_TEXT_SIZE,
  type TableLayout,
} from '~/features/display-board/model/table-fit'
import type { TablePlan, TableRow } from '~/features/display-board/model/table-sheet'
import { sanitizeText } from '~/shared/utils/sanitize-text'
import { BOARD_PDF_INK, BOARD_PDF_MUTED, BoardPdfMasthead, BoardPdfPage, SheetText } from './board-pdf'

// The printable « Tableau de rotation », drawn from the plan the screen draws too (table-sheet), already reduced to what
// prints (printablePlan). Its text takes the size table-fit chose: the head is an accent band with white capitals, rows
// alternate a light grey, the dates sit in the accent or in an accent chip. Past eight columns the columns split in two
// tables side by side, each with its own date column. Rows never break across pages; the head repeats on each.

const ZEBRA = '#eef0f2'
const WHITE = '#ffffff'
const CHIP_RADIUS = 3

const styles = StyleSheet.create({
  segment: { flexDirection: 'row', flex: 1 },
  segmentGap: { marginLeft: TABLE_SEGMENT_GAP },
  label: { paddingLeft: TABLE_CELL_LEFT, paddingRight: TABLE_CELL_PADDING },
  cell: { flex: 1, paddingLeft: TABLE_CELL_LEFT, paddingRight: TABLE_CELL_PADDING },
  cellsRow: { flexDirection: 'row', flex: 1 },
  head: { flexDirection: 'row', paddingVertical: TABLE_HEAD_PADDING },
  row: { flexDirection: 'row' },
  textBlock: { marginTop: TABLE_TEXT_GAP },
  item: { flexDirection: 'row', fontSize: TABLE_TEXT_SIZE, lineHeight: TABLE_LINE_HEIGHT, marginTop: 2 },
  bullet: { width: 12 },
  itemText: { flex: 1 },
})

function HeadRow({ plan, layout, accentColor }: { plan: TablePlan; layout: TableLayout; accentColor: string }) {
  const { size, segments, labelWidth } = layout
  return (
    <View fixed style={[styles.head, { backgroundColor: accentColor }]}>
      {segments.map((indexes, segmentIndex) => (
        <View
          key={indexes[0] ?? segmentIndex}
          style={[styles.segment, segmentIndex > 0 ? styles.segmentGap : undefined]}
        >
          <View style={[styles.label, { width: labelWidth }]}>
            <SheetText style={{ lineHeight: TABLE_LINE_HEIGHT, color: WHITE, fontSize: size, fontWeight: 'bold' }}>
              {headLabelOf(plan)}
            </SheetText>
          </View>
          {indexes.map(index => (
            <View key={plan.columns[index]?.key ?? index} style={styles.cell}>
              <SheetText style={{ lineHeight: TABLE_LINE_HEIGHT, color: WHITE, fontSize: size, fontWeight: 'bold' }}>
                {headText(plan.columns[index]?.label ?? '')}
              </SheetText>
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

function BodyRow({
  row,
  index,
  layout,
  accentColor,
  chips,
}: {
  row: TableRow
  index: number
  layout: TableLayout
  accentColor: string
  chips: boolean
}) {
  const { size, segments, labelWidth } = layout
  // A row's markers print beside its first held task, in bold. The row takes the height table-fit measured for it.
  const markerAt = row.cells.findIndex(cell => cell.text != null)
  const zebra = index % 2 === 1 ? { backgroundColor: ZEBRA } : undefined
  const labelStyle = chips ? { backgroundColor: accentColor, borderRadius: CHIP_RADIUS } : undefined
  return (
    <View wrap={false} style={[styles.row, zebra, { height: layout.rows[index] }]}>
      {segments.map((indexes, segmentIndex) => (
        <View
          key={indexes[0] ?? segmentIndex}
          style={[styles.segment, segmentIndex > 0 ? styles.segmentGap : undefined]}
        >
          <View style={[styles.label, { width: labelWidth }, labelStyle]}>
            <SheetText
              style={{
                fontSize: size,
                fontWeight: 'bold',
                color: chips ? WHITE : accentColor,
              }}
            >
              {row.label}
            </SheetText>
          </View>
          {indexes.map(column => {
            const cell = row.cells[column]
            const held = cell?.text != null
            return (
              <View key={column} style={styles.cell}>
                <SheetText
                  style={{
                    lineHeight: TABLE_LINE_HEIGHT,
                    fontSize: size,
                    color: held ? BOARD_PDF_INK : BOARD_PDF_MUTED,
                  }}
                >
                  {cell?.text ?? '—'}
                  {column === markerAt &&
                    row.markers.map(marker => (
                      <SheetText
                        key={marker}
                        style={{ lineHeight: TABLE_LINE_HEIGHT, fontSize: size, fontWeight: 'bold' }}
                      >{`  ${marker}`}</SheetText>
                    ))}
                </SheetText>
              </View>
            )
          })}
        </View>
      ))}
    </View>
  )
}

function TextBlock({ plan }: { plan: TablePlan }) {
  if (plan.text.length === 0) return null
  return (
    <View style={styles.textBlock}>
      {plan.text.map(block =>
        block.kind === 'list' ? (
          <View key={block.id}>
            {block.items.map(item => (
              <View key={item} style={styles.item} wrap={false}>
                <SheetText style={styles.bullet}>•</SheetText>
                <SheetText style={styles.itemText}>{sanitizeText(item)}</SheetText>
              </View>
            ))}
          </View>
        ) : (
          <SheetText key={block.id} style={{ fontSize: TABLE_TEXT_SIZE, lineHeight: TABLE_LINE_HEIGHT, marginTop: 2 }}>
            {sanitizeText(block.text)}
          </SheetText>
        ),
      )}
    </View>
  )
}

export function TableDocument({
  plan,
  layout,
  title,
  congregationName,
  asOf,
  typeface,
  accentColor,
  chips,
}: {
  /** The plan as it prints (printablePlan): nothing restricted, no column left empty. */
  plan: TablePlan
  /** The size, tables and first-column width table-fit chose. */
  layout: TableLayout
  title: string
  congregationName: string
  asOf: string
  typeface: BoardTypeface
  accentColor: string
  /** Dates in an accent chip, white text, rather than in the accent. */
  chips: boolean
}) {
  return (
    <Document title={sanitizeText(title)}>
      <BoardPdfPage typeface={typeface} accentColor={accentColor} orientation={layout.orientation}>
        <BoardPdfMasthead congregationName={congregationName} title={title} asOf={asOf} />
        {plan.columns.length > 0 && <HeadRow plan={plan} layout={layout} accentColor={accentColor} />}
        {plan.rows.map((row, index) => (
          <BodyRow key={row.id} row={row} index={index} layout={layout} accentColor={accentColor} chips={chips} />
        ))}
        <TextBlock plan={plan} />
      </BoardPdfPage>
    </Document>
  )
}
