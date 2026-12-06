import { Document, StyleSheet, View } from '@react-pdf/renderer'
import type { BoardTypeface } from '~/features/display-board/model/board-appearance'
import { textBlockOf } from '~/features/display-board/model/events-list-sheet'
import type { WeekCellEntry, WeekDay, WeekPart, WeekPlan } from '~/features/display-board/model/week-agenda'
import { type WeekDateLabels, weekDateLabels, weekdayHeading } from '~/features/display-board/model/week-agenda-dates'
import { changeText, groupReading, partLabel, ruleReading } from '~/features/display-board/ui/dynamic/week-agenda-text'
import * as m from '~/i18n/paraglide/messages'
import { sanitizeText } from '~/shared/utils/sanitize-text'
import { BOARD_PDF_MUTED, BoardPdfMasthead, BoardPdfPage, SheetText } from './board-pdf'

// The printed « Agenda hebdomadaire »: the same plan as the screen (week-agenda), read for paper: no marks of the reader,
// no « À pourvoir », the « Par groupe » cell with its common time and place. A week grid, the changes to come in their
// cells, the one-time changes under it, then the legend and the text block.

const DAY_WIDTH = 74

const styles = StyleSheet.create({
  grid: { flexDirection: 'column', marginBottom: 10 },
  head: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#000000', paddingBottom: 3 },
  row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: BOARD_PDF_MUTED, paddingVertical: 4 },
  untimedRow: { flexDirection: 'row', paddingVertical: 4 },
  day: { width: DAY_WIDTH, fontSize: 10, fontWeight: 'bold' },
  head_cell: { flex: 1, fontSize: 10, fontWeight: 'bold', paddingRight: 6 },
  cell: { flex: 1, paddingRight: 6 },
  untimed: { flex: 1 },
  idle: { flex: 1, fontSize: 10, color: BOARD_PDF_MUTED },
  time: { fontSize: 10, fontWeight: 'bold' },
  line: { fontSize: 9.5 },
  change: { fontSize: 9, marginTop: 2, color: BOARD_PDF_MUTED },
  heading: { fontSize: 10, fontWeight: 'bold', marginTop: 8, marginBottom: 3 },
  note: { fontSize: 9.5, marginTop: 2 },
  text: { fontSize: 10, marginTop: 4 },
  item: { flexDirection: 'row', fontSize: 10, marginTop: 2 },
  bullet: { width: 12 },
  itemText: { flex: 1 },
})

function Entry({ entry, dates }: { entry: WeekCellEntry; dates: WeekDateLabels }) {
  if (entry.kind === 'groups') {
    const reading = groupReading(entry, dates, { screen: false, canAct: false })
    return (
      <View>
        {entry.title && <SheetText style={styles.line}>{sanitizeText(entry.title)}</SheetText>}
        <SheetText style={styles.time}>{m.board_week_by_group()}</SheetText>
        {reading.common?.time && <SheetText style={styles.line}>{reading.common.time}</SheetText>}
        {reading.common?.lines.map(line => (
          <SheetText key={line} style={styles.line}>
            {sanitizeText(line)}
          </SheetText>
        ))}
      </View>
    )
  }
  const view = ruleReading(entry, dates, { screen: false, canAct: false })
  return (
    <View>
      {view.title && <SheetText style={styles.line}>{sanitizeText(view.title)}</SheetText>}
      {view.startsOn && <SheetText style={styles.change}>{view.startsOn}</SheetText>}
      {view.time && <SheetText style={styles.time}>{view.time}</SheetText>}
      {view.lines.map(line => (
        <SheetText key={line} style={styles.line}>
          {sanitizeText(line)}
        </SheetText>
      ))}
      {view.conductors.length > 0 && <SheetText style={styles.line}>{view.conductors.join(', ')}</SheetText>}
      {view.changes.map(line => (
        <SheetText key={line} style={styles.change}>
          {sanitizeText(line)}
        </SheetText>
      ))}
      {view.endsOn && <SheetText style={styles.change}>{view.endsOn}</SheetText>}
    </View>
  )
}

function Stack({
  entries,
  dates,
  style,
}: {
  entries: WeekCellEntry[]
  dates: WeekDateLabels
  style: (typeof styles)[keyof typeof styles]
}) {
  return (
    <View style={style}>
      {entries.map((entry, index) => (
        <Entry key={index} entry={entry} dates={dates} />
      ))}
    </View>
  )
}

function Day({
  day,
  parts,
  dayName,
  dates,
}: {
  day: WeekDay
  parts: WeekPart[]
  dayName: string
  dates: WeekDateLabels
}) {
  if (day.empty) {
    return (
      <View style={styles.row} wrap={false}>
        <SheetText style={styles.day}>{dayName}</SheetText>
        <SheetText style={styles.idle}>{m.board_week_no_meeting()}</SheetText>
      </View>
    )
  }
  // An untimed repetition takes the row by its name, across the parts; the timed ones follow on their own line.
  const timed = parts.some(part => (day.parts[part]?.length ?? 0) > 0)
  return (
    <>
      {day.untimed.length > 0 && (
        <View style={timed ? styles.untimedRow : styles.row} wrap={false}>
          <SheetText style={styles.day}>{dayName}</SheetText>
          <Stack entries={day.untimed} dates={dates} style={styles.untimed} />
        </View>
      )}
      {timed && (
        <View style={styles.row} wrap={false}>
          <SheetText style={styles.day}>{day.untimed.length > 0 ? '' : dayName}</SheetText>
          {parts.map(part => (
            <Stack key={part} entries={day.parts[part] ?? []} dates={dates} style={styles.cell} />
          ))}
        </View>
      )}
    </>
  )
}

export function WeekAgendaDocument({
  plan,
  today,
  locale,
  title,
  congregationName,
  asOf,
  text,
  typeface,
  accentColor,
}: {
  plan: WeekPlan
  today: string
  locale: string
  title: string
  congregationName: string
  asOf: string
  text: string
  typeface: BoardTypeface
  accentColor: string
}) {
  const dates = weekDateLabels(today, locale)
  const blocks = textBlockOf(text)
  return (
    <Document title={sanitizeText(title)}>
      <BoardPdfPage typeface={typeface} accentColor={accentColor}>
        <BoardPdfMasthead congregationName={congregationName} title={title} asOf={asOf} />
        <View style={styles.grid}>
          <View style={styles.head}>
            <SheetText style={styles.day}> </SheetText>
            {plan.parts.map(part => (
              <SheetText key={part} style={styles.head_cell}>
                {partLabel(part)}
              </SheetText>
            ))}
          </View>
          {plan.days.map(day => (
            <Day
              key={day.weekDay}
              day={day}
              parts={plan.parts}
              dayName={weekdayHeading(day.weekDay, locale)}
              dates={dates}
            />
          ))}
        </View>
        {plan.changes.length > 0 && (
          <View>
            <SheetText style={styles.heading}>
              {m.board_week_changes_title({ date: dates.startsOn(plan.horizonEnd) })}
            </SheetText>
            {plan.changes.map(change => (
              <SheetText key={`${change.kind}-${change.day}-${change.group ?? ''}`} style={styles.note}>
                {sanitizeText(changeText(change, dates))}
              </SheetText>
            ))}
          </View>
        )}
        <SheetText style={styles.note}>{m.board_week_legend_parts()}</SheetText>
        {blocks.map(block =>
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
