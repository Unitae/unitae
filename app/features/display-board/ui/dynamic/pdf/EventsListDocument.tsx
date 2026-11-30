import { Document, StyleSheet, View } from '@react-pdf/renderer'
import type { BoardTypeface } from '~/features/display-board/model/board-appearance'
import type { EventsListGroup, EventsListPlan } from '~/features/display-board/model/events-list-sheet'
import { sanitizeText } from '~/shared/utils/sanitize-text'
import { BOARD_PDF_MUTED, BoardPdfMasthead, BoardPdfPage, boardPdfStyles, SheetText } from './board-pdf'

// The printable « Liste d’évènements », drawn from the plan the screen draws too (events-list-sheet): a section per kind,
// its events by date, the text block last. It flows over pages; a single event never splits across one.

const styles = StyleSheet.create({
  section: { marginBottom: 16 },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 },
  title: { fontSize: 14, lineHeight: 1.2, fontWeight: 'bold', maxWidth: '82%' },
  count: { fontSize: 10, color: BOARD_PDF_MUTED },
  entry: { flexDirection: 'row', gap: 14, paddingVertical: 4 },
  when: { width: 150, fontSize: 10, color: BOARD_PDF_MUTED },
  body: { flex: 1 },
  entryTitle: { fontSize: 11, fontWeight: 'bold' },
  field: { fontSize: 10, marginTop: 2 },
  fieldLabel: { color: BOARD_PDF_MUTED },
  text: { fontSize: 10, marginTop: 4 },
  item: { flexDirection: 'row', fontSize: 10, marginTop: 2 },
  bullet: { width: 12 },
  itemText: { flex: 1 },
})

function Group({ group }: { group: EventsListGroup }) {
  return (
    <View style={styles.section}>
      <View style={styles.heading} wrap={false} minPresenceAhead={40}>
        <SheetText style={styles.title}>{sanitizeText(group.name)}</SheetText>
        <SheetText style={styles.count}>{group.entries.length}</SheetText>
      </View>
      {group.entries.map((entry, index) => (
        <View key={entry.id} style={index === 0 ? styles.entry : [styles.entry, boardPdfStyles.entryRule]}>
          <View style={styles.when}>
            {entry.when.map(line => (
              <SheetText key={line}>{line}</SheetText>
            ))}
          </View>
          <View style={styles.body}>
            {entry.title && <SheetText style={styles.entryTitle}>{entry.title}</SheetText>}
            {entry.fields.map(field => (
              <View key={field.label} style={styles.field}>
                <SheetText>
                  <SheetText style={styles.fieldLabel}>{`${field.label} : `}</SheetText>
                  {field.lines[0]}
                </SheetText>
                {field.lines.slice(1).map(line => (
                  <SheetText key={line}>{line}</SheetText>
                ))}
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  )
}

export function EventsListDocument({
  plan,
  title,
  congregationName,
  asOf,
  typeface,
  accentColor,
}: {
  plan: EventsListPlan
  title: string
  congregationName: string
  asOf: string
  typeface: BoardTypeface
  accentColor: string
}) {
  return (
    <Document title={sanitizeText(title)}>
      <BoardPdfPage typeface={typeface} accentColor={accentColor}>
        <BoardPdfMasthead congregationName={congregationName} title={title} asOf={asOf} />
        {plan.groups.map(group => (
          <Group key={group.kindId} group={group} />
        ))}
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
      </BoardPdfPage>
    </Document>
  )
}
