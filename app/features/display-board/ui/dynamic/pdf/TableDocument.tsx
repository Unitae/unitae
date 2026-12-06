import { Document, StyleSheet, View } from '@react-pdf/renderer'
import type { BoardTypeface } from '~/features/display-board/model/board-appearance'
import {
  TABLE_COLUMNS_PER_PRINTED_TABLE,
  type TableColumn,
  type TablePlan,
  type TableRow,
  type TableRowLabel,
} from '~/features/display-board/model/table-sheet'
import * as m from '~/i18n/paraglide/messages'
import { sanitizeText } from '~/shared/utils/sanitize-text'
import { BOARD_PDF_INK, BOARD_PDF_MUTED, BoardPdfMasthead, BoardPdfPage, SheetText } from './board-pdf'

// The printable « Tableau » (spec event-documents §4.2), drawn from the plan the screen draws too (table-sheet): one row
// per event, the columns of its orientation, black rules of 1 pt between rows. Past eight columns the columns split in
// two tables side by side, each with its own week column. The current week is not marked on paper.

const LABEL_WIDTH = 118
const SEGMENT_GAP = 16

const styles = StyleSheet.create({
  head: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: BOARD_PDF_INK, paddingBottom: 3 },
  row: { borderBottomWidth: 1, borderBottomColor: BOARD_PDF_INK, paddingVertical: 4 },
  cells: { flexDirection: 'row' },
  segment: { flexDirection: 'row', flex: 1 },
  segmentGap: { marginLeft: SEGMENT_GAP },
  label: { width: LABEL_WIDTH, paddingRight: 6 },
  labelText: { fontSize: 10, fontWeight: 'bold' },
  columnHead: { flex: 1, paddingRight: 6, fontSize: 10, fontWeight: 'bold' },
  cell: { flex: 1, paddingRight: 6, fontSize: 10 },
  empty: { color: BOARD_PDF_MUTED },
  marker: { fontWeight: 'bold' },
  note: { fontSize: 9, marginTop: 2, paddingLeft: LABEL_WIDTH },
  text: { fontSize: 10, marginTop: 4 },
  item: { flexDirection: 'row', fontSize: 10, marginTop: 2 },
  bullet: { width: 12 },
  itemText: { flex: 1 },
  textBlock: { marginTop: 12 },
})

/** Column positions, split in halves when they are more than a printed table holds, side by side. */
export function printedSegments(count: number): number[][] {
  const all = Array.from({ length: count }, (_, index) => index)
  if (count <= TABLE_COLUMNS_PER_PRINTED_TABLE) return [all]
  const half = Math.ceil(count / 2)
  return [all.slice(0, half), all.slice(half)]
}

function HeadRow({
  columns,
  segments,
  rowLabel,
}: {
  columns: TableColumn[]
  segments: number[][]
  rowLabel: TableRowLabel
}) {
  return (
    <View fixed style={styles.head}>
      {segments.map((indexes, segmentIndex) => (
        <View
          key={indexes[0] ?? segmentIndex}
          style={[styles.segment, segmentIndex > 0 ? styles.segmentGap : undefined]}
        >
          <View style={styles.label}>
            <SheetText style={styles.labelText}>
              {rowLabel === 'day' ? m.board_table_row_head_day() : m.board_table_row_head_week()}
            </SheetText>
          </View>
          {indexes.map(index => (
            <SheetText key={columns[index]?.key ?? index} style={styles.columnHead}>
              {columns[index]?.label ?? ''}
            </SheetText>
          ))}
        </View>
      ))}
    </View>
  )
}

function BodyRow({ row, segments }: { row: TableRow; segments: number[][] }) {
  // A row's marker prints beside its first held duty, in bold. Its instructions print inside its own block.
  const markerAt = row.cells.findIndex(cell => cell.text != null)
  return (
    <View wrap={false} style={styles.row}>
      <View style={styles.cells}>
        {segments.map((indexes, segmentIndex) => (
          <View
            key={indexes[0] ?? segmentIndex}
            style={[styles.segment, segmentIndex > 0 ? styles.segmentGap : undefined]}
          >
            <View style={styles.label}>
              <SheetText style={styles.labelText}>{row.label}</SheetText>
            </View>
            {indexes.map(index => {
              const cell = row.cells[index]
              return (
                <View key={index} style={styles.cell}>
                  <SheetText style={cell?.text == null ? styles.empty : undefined}>
                    {cell?.text ?? '—'}
                    {index === markerAt &&
                      row.markers.map(marker => (
                        <SheetText key={marker} style={styles.marker}>{`  ${marker}`}</SheetText>
                      ))}
                  </SheetText>
                </View>
              )
            })}
          </View>
        ))}
      </View>
      {row.notes.map(note => (
        <SheetText key={note} style={styles.note}>
          {note}
        </SheetText>
      ))}
    </View>
  )
}

export function TableDocument({
  plan,
  title,
  congregationName,
  asOf,
  typeface,
  accentColor,
}: {
  plan: TablePlan
  title: string
  congregationName: string
  asOf: string
  typeface: BoardTypeface
  accentColor: string
}) {
  const segments = printedSegments(plan.columns.length)
  const printed = plan.rows.filter(row => !row.restricted)
  return (
    <Document title={sanitizeText(title)}>
      <BoardPdfPage
        typeface={typeface}
        accentColor={accentColor}
        orientation={plan.orientation === 'groups' ? 'landscape' : 'portrait'}
      >
        <BoardPdfMasthead congregationName={congregationName} title={title} asOf={asOf} />
        {plan.columns.length > 0 && <HeadRow columns={plan.columns} segments={segments} rowLabel={plan.rowLabel} />}
        {printed.map(row => (
          <BodyRow key={row.id} row={row} segments={segments} />
        ))}
        {plan.text.length > 0 && (
          <View style={styles.textBlock}>
            {plan.text.map(block =>
              block.kind === 'list' ? (
                <View key={block.id}>
                  {block.items.map(item => (
                    <View key={item} style={styles.item} wrap={false}>
                      <SheetText style={styles.bullet}>•</SheetText>
                      <SheetText style={styles.itemText}>{item}</SheetText>
                    </View>
                  ))}
                </View>
              ) : (
                <SheetText key={block.id} style={styles.text}>
                  {block.text}
                </SheetText>
              ),
            )}
          </View>
        )}
      </BoardPdfPage>
    </Document>
  )
}
