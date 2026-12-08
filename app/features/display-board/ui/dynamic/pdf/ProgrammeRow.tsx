import { StyleSheet, Text, View } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import { PROGRAMME_GAP, type ProgrammeColumns } from '~/features/display-board/model/programme-fit'
import { UNASSIGNED } from '~/features/display-board/model/programme-sheet'
import type { TextRun } from '~/features/display-board/model/sheet-text'
import * as m from '~/i18n/paraglide/messages'
import { BOARD_PDF_FAINT, BOARD_PDF_MUTED, BOARD_PDF_RULE, boardPdfStyles, type PdfStyle, SheetText } from './board-pdf'

// A programme row: a topic on the left, its duration in a column of its own, its assignee right-aligned in another. The
// rows are hairlines, never dotted leaders. Widths come from the sheet's columns, so every row of the sheet lines up.

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: PROGRAMME_GAP },
  topic: { flexGrow: 1, flexShrink: 1 },
  duration: { flexShrink: 0, textAlign: 'left' },
  who: { flexShrink: 0, textAlign: 'right' },
  hairline: { borderBottomWidth: 0.5, borderBottomColor: BOARD_PDF_RULE },
  durationText: { color: BOARD_PDF_MUTED },
})

/** « Prénom NOM » runs, the first name muted as on the other board sheets. */
export function Who({ runs, style }: { runs: TextRun[]; style: PdfStyle }) {
  if (runs.length === 1 && runs[0].text === UNASSIGNED) {
    return <SheetText style={[style, { color: BOARD_PDF_FAINT }]}>{UNASSIGNED}</SheetText>
  }
  const anonymized = runs.length === 1 && runs[0].text === m.board_read_status_anonymized_user()
  return (
    <SheetText style={anonymized ? [style, boardPdfStyles.anonymized] : style}>
      {runs.map((run, index) => (
        <Text key={index} style={run.weight === 'bold' ? boardPdfStyles.bold : boardPdfStyles.muted}>
          {run.text}
        </Text>
      ))}
    </SheetText>
  )
}

/** One part (or one room of a part): its topic, its duration and its assignee, on one hairline. */
export function PartRow({
  topic,
  duration,
  who,
  columns,
  indent,
  rule,
  rowStyle,
  textStyle,
  topicStyle,
}: {
  topic: ReactNode
  duration: string
  who: TextRun[]
  columns: ProgrammeColumns
  indent: number
  rule: boolean
  rowStyle: PdfStyle
  textStyle: PdfStyle
  topicStyle?: PdfStyle
}) {
  return (
    <View
      style={[rowStyle, styles.row, indent > 0 ? { marginLeft: indent } : {}, rule ? styles.hairline : {}]}
      wrap={false}
    >
      <SheetText style={[topicStyle ?? textStyle, styles.topic]}>{topic}</SheetText>
      {columns.duration > 0 && (
        <SheetText style={[textStyle, styles.duration, styles.durationText, { width: columns.duration }]}>
          {duration}
        </SheetText>
      )}
      <Who runs={who} style={{ ...(textStyle as object), ...styles.who, width: columns.who }} />
    </View>
  )
}

/** The topic line of a part held in several rooms: its name and duration; the rooms follow under it. */
export function TopicLine({
  topic,
  duration,
  columns,
  rowStyle,
  textStyle,
}: {
  topic: string
  duration: string
  columns: ProgrammeColumns
  rowStyle: PdfStyle
  textStyle: PdfStyle
}) {
  return (
    <View style={[rowStyle, styles.row]} wrap={false}>
      <SheetText style={[textStyle, styles.topic]}>{topic}</SheetText>
      {columns.duration > 0 && (
        <SheetText style={[textStyle, styles.duration, styles.durationText, { width: columns.duration }]}>
          {duration}
        </SheetText>
      )}
    </View>
  )
}
