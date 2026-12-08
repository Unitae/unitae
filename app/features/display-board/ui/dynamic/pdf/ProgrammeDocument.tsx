import { Document, StyleSheet, View } from '@react-pdf/renderer'
import type { BoardTypeface } from '~/features/display-board/model/board-appearance'
import {
  type ProgrammeColumns,
  type ProgrammeFit,
  programmeSpacing,
} from '~/features/display-board/model/programme-fit'
import {
  assigneeRuns,
  durationText,
  formatMeetingDate,
  PROGRAMME_LINE_HEIGHT,
  type ProgrammeUnit,
  sectionSheetColor,
  serviceRuns,
  TRACK_INDENT,
  topicText,
  trackLabel,
} from '~/features/display-board/model/programme-sheet'
import { groupPartsBySlot } from '~/features/events'
import * as m from '~/i18n/paraglide/messages'
import { sanitizeText } from '~/shared/utils/sanitize-text'
import { BOARD_PDF_MUTED, BOARD_PDF_RULE, BoardPdfMasthead, BoardPdfPage, boardPdfStyles, SheetText } from './board-pdf'
import { PartRow, TopicLine, Who } from './ProgrammeRow'

// The printable programme: one meeting after another down the page, each part a hairline row with its duration in a
// column of its own and its assignee right-aligned, the services in a grid underneath. A meeting never breaks across
// pages, so its date can never sit alone at the bottom of one; a meeting taller than a page flows instead of losing
// what does not fit. The text size and the columns come from `fitProgrammeSheet`.

function makeStyles(s: number) {
  const sp = programmeSpacing(s)
  const text = { fontSize: s, lineHeight: PROGRAMME_LINE_HEIGHT }
  return StyleSheet.create({
    text,
    muted: { ...text, color: BOARD_PDF_MUTED },
    templateHeading: {
      fontSize: 1.6 * s,
      lineHeight: PROGRAMME_LINE_HEIGHT,
      fontWeight: 'bold',
      marginTop: sp.templateTop,
      marginBottom: sp.templateBottom,
    },
    unit: { marginBottom: sp.meetingBottom },
    attendance: { ...text, color: BOARD_PDF_MUTED, marginBottom: sp.attendanceBottom },
    heading: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      marginBottom: sp.headingBottom,
    },
    date: { fontSize: 1.4 * s, lineHeight: PROGRAMME_LINE_HEIGHT, fontWeight: 'bold' },
    eventName: { ...text, color: BOARD_PDF_MUTED, marginLeft: 8, flexShrink: 1, textAlign: 'right' },
    section: { ...text, fontWeight: 'bold', marginTop: sp.section },
    row: { paddingTop: sp.rowPadding, paddingBottom: sp.rowPadding },
    topicLine: { paddingTop: sp.rowPadding },
    track: { marginLeft: TRACK_INDENT },
    services: {
      marginTop: sp.servicesTop,
      paddingTop: sp.servicesPadding,
      borderTopWidth: 0.75,
      borderTopColor: BOARD_PDF_RULE,
    },
    serviceGrid: { flexDirection: 'row', flexWrap: 'wrap' },
    serviceTitle: { ...text, width: '100%', fontWeight: 'bold', color: BOARD_PDF_MUTED },
    gridService: {
      width: '50%',
      flexDirection: 'row',
      paddingVertical: sp.serviceRowPadding,
      paddingRight: 10,
    },
    gridServiceName: { ...text, width: '40%', color: BOARD_PDF_MUTED },
    gridServiceWho: { ...text, width: '60%' },
  })
}

type Styles = ReturnType<typeof makeStyles>

function Unit({
  unit,
  index,
  keepWhole,
  styles,
  columns,
  timezone,
}: {
  unit: ProgrammeUnit
  index: number
  keepWhole: boolean
  styles: Styles
  columns: ProgrammeColumns
  timezone: string
}) {
  const first = index === 0 || unit.templateHeading != null
  const titled = unit.serviceGroups.length > 1
  return (
    <View style={first ? styles.unit : [styles.unit, boardPdfStyles.entryRule]} wrap={!keepWhole}>
      {unit.templateHeading && (
        <SheetText style={styles.templateHeading}>{sanitizeText(unit.templateHeading)}</SheetText>
      )}
      <View style={styles.heading}>
        <SheetText style={styles.date}>{formatMeetingDate(unit.event.startDate, timezone)}</SheetText>
        <SheetText style={styles.eventName}>{sanitizeText(unit.event.name)}</SheetText>
      </View>
      {unit.showParts &&
        groupPartsBySlot(unit.event.eventParts).map((group, groupIndex) => (
          <View key={groupIndex}>
            {group.section !== '' && (
              <SheetText style={[styles.section, { color: sectionSheetColor(group.section, BOARD_PDF_MUTED) }]}>
                {sanitizeText(group.section)}
              </SheetText>
            )}
            {group.slots.map((slot, slotIndex) => {
              const [part] = slot.parts
              if (slot.parts.length === 1) {
                return (
                  <PartRow
                    key={slotIndex}
                    topic={topicText(part)}
                    duration={durationText(part)}
                    who={assigneeRuns(part)}
                    columns={columns}
                    indent={0}
                    rule
                    rowStyle={styles.row}
                    textStyle={styles.text}
                  />
                )
              }
              return (
                <View key={slotIndex}>
                  <TopicLine
                    topic={topicText(part)}
                    duration={durationText(part)}
                    columns={columns}
                    rowStyle={styles.topicLine}
                    textStyle={styles.text}
                  />
                  {slot.parts.map((room, roomIndex) => (
                    <PartRow
                      key={room.id}
                      topic={trackLabel(room, roomIndex)}
                      duration=""
                      who={assigneeRuns(room)}
                      columns={columns}
                      indent={TRACK_INDENT}
                      rule
                      rowStyle={styles.row}
                      textStyle={styles.text}
                      topicStyle={styles.muted}
                    />
                  ))}
                </View>
              )
            })}
          </View>
        ))}
      {/* Schedule by schedule when the meeting holds several, each under its title; one untitled grid otherwise. */}
      {unit.serviceGroups.map((group, groupIndex) => (
        <View key={groupIndex} style={[styles.services, styles.serviceGrid]}>
          {(titled || group.title != null) && (
            <SheetText style={styles.serviceTitle}>
              {sanitizeText(group.title ?? m.board_programme_services_title())}
            </SheetText>
          )}
          {group.services.map((service, index) => (
            <View key={index} style={styles.gridService}>
              <SheetText style={styles.gridServiceName}>{sanitizeText(service.name)}</SheetText>
              <Who runs={serviceRuns(service)} style={styles.gridServiceWho} />
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

export function ProgrammeDocument({
  units,
  fit,
  attendanceText,
  timezone,
  title,
  congregationName,
  asOf,
  typeface,
  accentColor,
}: {
  units: ProgrammeUnit[]
  fit: ProgrammeFit
  /** Last week's attendance line, already written, or null when the sheet shows none. */
  attendanceText: string | null
  timezone: string
  title: string
  congregationName: string
  asOf: string
  typeface: BoardTypeface
  accentColor: string
}) {
  const styles = makeStyles(fit.size)
  return (
    <Document title={sanitizeText(title)}>
      <BoardPdfPage typeface={typeface} accentColor={accentColor}>
        <BoardPdfMasthead congregationName={congregationName} title={title} asOf={asOf} />
        {attendanceText != null && <SheetText style={styles.attendance}>{sanitizeText(attendanceText)}</SheetText>}
        {units.map((unit, index) => (
          <Unit
            key={index}
            unit={unit}
            index={index}
            keepWhole={fit.keepWhole[index] ?? true}
            styles={styles}
            columns={fit.columns}
            timezone={timezone}
          />
        ))}
      </BoardPdfPage>
    </Document>
  )
}
