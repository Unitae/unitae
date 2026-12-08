import { Document, View } from '@react-pdf/renderer'
import type { BoardTypeface } from '~/features/display-board/model/board-appearance'
import {
  COLUMN_GAP,
  DATE_BLOCK_WIDTH,
  DATE_GAP,
  type EventsListSheetPlan,
  HEAD_GAP,
  HEAD_TOP,
  type SheetEntry,
} from '~/features/display-board/model/events-list-pages'
import type { EventsListShape } from '~/features/display-board/model/events-list-shape'
import { sanitizeText } from '~/shared/utils/sanitize-text'
import { BOARD_PDF_INK, BoardPdfLabel, BoardPdfMasthead, BoardPdfPage, SheetText } from './board-pdf'

// The printed « Liste d’évènements », drawn from the pages the planner made (events-list-pages): each page holds the
// columns and the text block it was given, so the sheet prints what was measured. A « grandes rubriques » entry sets
// its dates bold and its values under them, or beside them in a date block; a compact line is one line.

const LEADING = 1.3

function EntryView({
  entry,
  size,
  headSize,
  shape,
  dateBlock,
}: {
  entry: SheetEntry
  size: number
  headSize: number
  shape: EventsListShape
  dateBlock: 'below' | 'left'
}) {
  const { unit, head } = entry
  const compact = shape === 'compact'
  const heading =
    head == null ? null : (
      <BoardPdfLabel
        style={{
          fontSize: headSize,
          lineHeight: 1.2,
          fontWeight: 'bold',
          marginBottom: HEAD_GAP,
          ...(compact
            ? {
                marginTop: HEAD_TOP,
                borderBottomWidth: 1,
                borderBottomColor: BOARD_PDF_INK,
                paddingBottom: 2,
                marginBottom: 3,
              }
            : {}),
        }}
      >
        {sanitizeText(head)}
      </BoardPdfLabel>
    )
  const values = unit.values.map(value => (
    <SheetText key={value} style={{ fontSize: size, lineHeight: LEADING, marginTop: 2 }}>
      {sanitizeText(value)}
    </SheetText>
  ))

  if (dateBlock === 'left' && unit.dates.length > 0) {
    return (
      <View style={{ flexDirection: 'row', marginBottom: unit.gap }} wrap={false}>
        <View style={{ width: DATE_BLOCK_WIDTH }}>
          {unit.dates.map(date => (
            <SheetText key={date} style={{ fontSize: size, lineHeight: LEADING, fontWeight: 'bold' }}>
              {sanitizeText(date)}
            </SheetText>
          ))}
        </View>
        <View style={{ width: DATE_GAP }} />
        <View style={{ flex: 1 }}>
          {heading}
          {values}
        </View>
      </View>
    )
  }

  return (
    <View style={{ marginBottom: unit.gap }} wrap={false}>
      {heading}
      {unit.dates.map(date => (
        <SheetText key={date} style={{ fontSize: size, lineHeight: LEADING, fontWeight: 'bold' }}>
          {sanitizeText(date)}
        </SheetText>
      ))}
      {values}
    </View>
  )
}

export function EventsListDocument({
  sheet,
  shape,
  dateBlock,
  title,
  congregationName,
  asOf,
  typeface,
  accentColor,
}: {
  sheet: EventsListSheetPlan
  shape: EventsListShape
  dateBlock: 'below' | 'left'
  title: string
  congregationName: string
  asOf: string
  typeface: BoardTypeface
  accentColor: string
}) {
  const headSize = sheet.size + (shape === 'headings' ? 2 : 1)
  return (
    <Document title={sanitizeText(title)}>
      {sheet.pages.map((page, index) => (
        <BoardPdfPage key={index} typeface={typeface} accentColor={accentColor}>
          {page.first && <BoardPdfMasthead congregationName={congregationName} title={title} asOf={asOf} />}
          {page.columns.length > 0 && (
            <View style={{ flexDirection: 'row' }}>
              {page.columns.map((entries, column) => (
                <View key={column} style={{ flex: 1, marginLeft: column > 0 ? COLUMN_GAP : 0 }}>
                  {entries.map((entry, position) => (
                    <EntryView
                      key={position}
                      entry={entry}
                      size={sheet.size}
                      headSize={headSize}
                      shape={shape}
                      dateBlock={dateBlock}
                    />
                  ))}
                </View>
              ))}
            </View>
          )}
          {page.text.map(block =>
            block.kind === 'list' ? (
              <View key={block.id} style={{ marginTop: 4 }}>
                {block.items.map(item => (
                  <View key={item} style={{ flexDirection: 'row', fontSize: sheet.size, marginTop: 1 }} wrap={false}>
                    <SheetText style={{ width: 12, fontSize: sheet.size }}>•</SheetText>
                    <SheetText style={{ flex: 1, fontSize: sheet.size }}>{item}</SheetText>
                  </View>
                ))}
              </View>
            ) : (
              <SheetText key={block.id} style={{ marginTop: 4, fontSize: sheet.size, lineHeight: LEADING }}>
                {block.text}
              </SheetText>
            ),
          )}
        </BoardPdfPage>
      ))}
    </Document>
  )
}
