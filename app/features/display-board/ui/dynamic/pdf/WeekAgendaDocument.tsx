import { Document, Rect, StyleSheet, Svg, View } from '@react-pdf/renderer'
import type { BoardTypeface } from '~/features/display-board/model/board-appearance'
import { textBlockOf } from '~/features/display-board/model/events-list-sheet'
import type { WeekCellEntry, WeekDay, WeekFormat, WeekPart, WeekPlan } from '~/features/display-board/model/week-agenda'
import { type WeekDateLabels, weekDateLabels, weekdayHeading } from '~/features/display-board/model/week-agenda-dates'
import type { WeekLayout } from '~/features/display-board/model/week-agenda-sheet'
import { WEEK_DAY_WIDTH } from '~/features/display-board/model/week-agenda-sheet'
import {
  changeText,
  commonDetail,
  displayedLines,
  formatWord,
  holderLineText,
  legendLines,
  partLabel,
  weekendLabel,
} from '~/features/display-board/ui/dynamic/week-agenda-text'
import * as m from '~/i18n/paraglide/messages'
import { sanitizeText } from '~/shared/utils/sanitize-text'
import { BOARD_PDF_MUTED, BoardPdfMasthead, BoardPdfPage, SheetText } from './board-pdf'

// The printed « Agenda hebdomadaire »: the same plan as the screen, read for paper: four fixed columns (Matin, Midi,
// Après-midi, Soir), the weekend in one row when it prints the same, the changes to come under the grid, the legend and
// the text block. The format is a drawn mark with its word; the layout options shade empty cells, band the day column or
// the header in the accent (white text). Its text size is fitted by week-agenda-sheet.

const EMPTY_GREY = '#e9ebee'

/** The sizes a size step derives from the text size: the body, the small print and the day names. */
function makeStyles(size: number) {
  return StyleSheet.create({
    grid: { flexDirection: 'column', marginBottom: 10 },
    head: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#000000', paddingBottom: 3 },
    row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: BOARD_PDF_MUTED },
    day: { width: WEEK_DAY_WIDTH, fontSize: size, fontWeight: 'bold', paddingVertical: 4, paddingRight: 4 },
    dayBand: { width: WEEK_DAY_WIDTH, paddingVertical: 4, paddingHorizontal: 4 },
    headCell: { flex: 1, fontSize: size, fontWeight: 'bold', paddingRight: 6 },
    cell: { flex: 1, paddingVertical: 4, paddingRight: 6 },
    cellGrey: { flex: 1, paddingVertical: 4, paddingRight: 6, backgroundColor: EMPTY_GREY },
    fullCell: { flex: 1, paddingVertical: 4, paddingRight: 6 },
    time: { fontSize: size, fontWeight: 'bold' },
    line: { fontSize: size - 0.5 },
    format: { flexDirection: 'row', alignItems: 'center', fontSize: size - 0.5, fontWeight: 'bold', marginTop: 1 },
    entry: { marginBottom: 3 },
    heading: { fontSize: size, fontWeight: 'bold', marginTop: 8, marginBottom: 3 },
    note: { fontSize: size - 0.5, marginTop: 2 },
    legend: { flexDirection: 'row', alignItems: 'center', fontSize: size - 0.5, marginTop: 2 },
    text: { fontSize: size, marginTop: 4 },
    item: { flexDirection: 'row', fontSize: size, marginTop: 2 },
    bullet: { width: 12 },
    itemText: { flex: 1 },
  })
}

type Styles = ReturnType<typeof makeStyles>

/** The format's mark, drawn as a shape in the accent: filled (on site), half-filled (hybrid), an outline (videoconference). */
function FormatMark({ format, color }: { format: WeekFormat; color: string }) {
  return (
    <Svg width={8} height={8} viewBox="0 0 9 9" style={{ marginRight: 3 }}>
      <Rect x={0.5} y={0.5} width={8} height={8} fill={format === 'on-site' ? color : 'none'} stroke={color} />
      {format === 'hybrid' && <Rect x={0.5} y={0.5} width={4} height={8} fill={color} />}
    </Svg>
  )
}

function FormatLine({ format, color, styles }: { format: WeekFormat; color: string; styles: Styles }) {
  return (
    <View style={styles.format}>
      <FormatMark format={format} color={color} />
      <SheetText style={{ fontSize: styles.line.fontSize, fontWeight: 'bold' }}>{formatWord(format)}</SheetText>
    </View>
  )
}

function Entry({ entry, color, styles }: { entry: WeekCellEntry; color: string; styles: Styles }) {
  if (entry.kind === 'groups') {
    return (
      <View style={styles.entry}>
        {entry.title && <SheetText style={styles.line}>{sanitizeText(entry.title)}</SheetText>}
        <SheetText style={styles.time}>{m.board_week_by_group()}</SheetText>
        {entry.common != null ? (
          <>
            {entry.common.time && <SheetText style={styles.line}>{entry.common.time}</SheetText>}
            {displayedLines(entry.common.lines, entry.common.format).map(line => (
              <SheetText key={line} style={styles.line}>
                {sanitizeText(line)}
              </SheetText>
            ))}
            {entry.common.format && <FormatLine format={entry.common.format} color={color} styles={styles} />}
          </>
        ) : (
          entry.groups.map(group => (
            <SheetText key={group.id} style={styles.line}>
              {`${group.name} · ${commonDetail(group)}`}
            </SheetText>
          ))
        )}
      </View>
    )
  }
  return (
    <View style={styles.entry}>
      {entry.title && <SheetText style={styles.line}>{sanitizeText(entry.title)}</SheetText>}
      {entry.time && <SheetText style={styles.time}>{entry.time}</SheetText>}
      {displayedLines(entry.lines, entry.format).map(line => (
        <SheetText key={line} style={styles.line}>
          {sanitizeText(line)}
        </SheetText>
      ))}
      {entry.format && <FormatLine format={entry.format} color={color} styles={styles} />}
      {entry.holders.map((holder, index) => (
        <SheetText key={index} style={styles.line}>
          {sanitizeText(holderLineText(holder, { screen: false, canAct: false }))}
        </SheetText>
      ))}
    </View>
  )
}

function Stack({
  entries,
  color,
  styles,
  cellStyle,
}: {
  entries: WeekCellEntry[]
  color: string
  styles: Styles
  cellStyle: Styles['cell']
}) {
  return (
    <View style={cellStyle}>
      {entries.map((entry, index) => (
        <Entry key={index} entry={entry} color={color} styles={styles} />
      ))}
    </View>
  )
}

function DayLabel({ label, band, color, styles }: { label: string; band: boolean; color: string; styles: Styles }) {
  if (!band) return <SheetText style={{ ...styles.day, color }}>{label}</SheetText>
  return (
    <View style={{ ...styles.dayBand, backgroundColor: color }}>
      <SheetText style={{ fontSize: styles.day.fontSize, fontWeight: 'bold', color: '#ffffff' }}>{label}</SheetText>
    </View>
  )
}

function Day({
  day,
  label,
  plan,
  layout,
  color,
  styles,
}: {
  day: WeekDay
  label: string
  plan: WeekPlan
  layout: WeekLayout
  color: string
  styles: Styles
}) {
  const band = layout.dayColumn === 'band'
  const timed = plan.parts.some(part => (day.parts[part]?.length ?? 0) > 0)
  return (
    <>
      {day.untimed.length > 0 && (
        <View style={styles.row} wrap={false}>
          <DayLabel label={label} band={band} color={color} styles={styles} />
          <Stack entries={day.untimed} color={color} styles={styles} cellStyle={styles.fullCell} />
        </View>
      )}
      {(day.untimed.length === 0 || timed) && (
        <View style={styles.row} wrap={false}>
          {day.untimed.length === 0 ? (
            <DayLabel label={label} band={band} color={color} styles={styles} />
          ) : (
            <View style={{ width: WEEK_DAY_WIDTH }} />
          )}
          {plan.parts.map((part: WeekPart) => {
            const entries = day.parts[part] ?? []
            const grey = layout.emptyCells === 'grey' && entries.length === 0
            return (
              <Stack
                key={part}
                entries={entries}
                color={color}
                styles={styles}
                cellStyle={grey ? styles.cellGrey : styles.cell}
              />
            )
          })}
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
  layout,
  size,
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
  layout: WeekLayout
  size: number
}) {
  const styles = makeStyles(size)
  const dates: WeekDateLabels = weekDateLabels(today, locale)
  const blocks = textBlockOf(text)
  const days = plan.days.filter(day => !(plan.weekendShared && day.weekDay === 0))
  const headBand = layout.header === 'band'
  return (
    <Document title={sanitizeText(title)}>
      <BoardPdfPage typeface={typeface} accentColor={accentColor}>
        <BoardPdfMasthead congregationName={congregationName} title={title} asOf={asOf} />
        <View style={styles.grid}>
          <View
            style={headBand ? { flexDirection: 'row', backgroundColor: accentColor, paddingVertical: 3 } : styles.head}
          >
            <SheetText style={{ ...styles.day, color: headBand ? '#ffffff' : '#000000' }}> </SheetText>
            {plan.parts.map(part => (
              <SheetText key={part} style={{ ...styles.headCell, color: headBand ? '#ffffff' : '#000000' }}>
                {partLabel(part)}
              </SheetText>
            ))}
          </View>
          {days.map(day => (
            <Day
              key={day.weekDay}
              day={day}
              label={plan.weekendShared && day.weekDay === 6 ? weekendLabel() : weekdayHeading(day.weekDay, locale)}
              plan={plan}
              layout={layout}
              color={accentColor}
              styles={styles}
            />
          ))}
        </View>
        {plan.changes.length > 0 && (
          <View>
            <SheetText style={{ ...styles.heading, color: accentColor }}>
              {m.board_week_changes_title({ date: dates.startsOn(plan.horizonEnd) })}
            </SheetText>
            {plan.changes.map((change, index) => (
              <SheetText key={index} style={styles.note}>
                {sanitizeText(changeText(change, dates))}
              </SheetText>
            ))}
          </View>
        )}
        <View style={{ marginTop: 6 }}>
          {legendLines().map(line => (
            <View key={line.format} style={styles.legend}>
              <FormatMark format={line.format} color={accentColor} />
              <SheetText style={styles.note}>{sanitizeText(line.text)}</SheetText>
            </View>
          ))}
          <SheetText style={styles.note}>{m.board_week_legend_parts()}</SheetText>
        </View>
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
