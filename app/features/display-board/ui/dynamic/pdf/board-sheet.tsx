import type { DocumentProps } from '@react-pdf/renderer'
import type { ReactElement } from 'react'
import {
  type AttendanceLineMeeting,
  attendanceLineItems,
  sheetShowsAttendance,
} from '~/features/display-board/model/attendance-line'
import {
  BOARD_ACCENT_COLOR,
  BOARD_LAYOUTS,
  type BoardAppearance,
  type BoardLayout,
  isBoardLayout,
} from '~/features/display-board/model/board-appearance'
import { auxiliaryMonthLabel } from '~/features/display-board/model/board-roster'
import { DynamicType, type ProgrammeDynamicConfig } from '~/features/display-board/model/dynamic-document.type'
import { fitEventsListSheet } from '~/features/display-board/model/events-list-pages'
import {
  eventsListChoicesOf,
  printedCountOf,
  resolveEventsListShape,
} from '~/features/display-board/model/events-list-shape'
import type { EventsListPlan } from '~/features/display-board/model/events-list-sheet'
import { textBlockOf } from '~/features/display-board/model/events-list-sheet'
import { fitOrganigramSheet } from '~/features/display-board/model/organigram-sheet'
import { fitPioneersSheet, type SheetPioneer } from '~/features/display-board/model/pioneers-sheet'
import { fitProgrammeSheet } from '~/features/display-board/model/programme-fit'
import { programmePdfOptions } from '~/features/display-board/model/programme-pdf-options'
import { programmeUnits } from '~/features/display-board/model/programme-sheet'
import type { ProgrammeSheetEvent, ServiceSchedule } from '~/features/display-board/model/programme-sheet.type'
import { fitGroupsSheet, type SheetPublisherGroup } from '~/features/display-board/model/publisher-groups-sheet'
import { fitTableSheet } from '~/features/display-board/model/table-fit'
import { printablePlan, type TablePlan } from '~/features/display-board/model/table-sheet'
import type { WeekPlan } from '~/features/display-board/model/week-agenda'
import { weekDateLabels } from '~/features/display-board/model/week-agenda-dates'
import { fitWeekSheetSize, type WeekSheetTail, weekLayoutOf } from '~/features/display-board/model/week-agenda-sheet'
import { loadBoardPdfTypeface } from '~/features/display-board/server/board-pdf-fonts.server'
import { changeText, legendLines } from '~/features/display-board/ui/dynamic/week-agenda-text'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { OrganigramNode } from '~/shared/domain/organigram.queries'
import { formatEventDate } from '~/shared/utils/event-time'
import { EventsListDocument } from './EventsListDocument'
import { OrganigramDocument } from './OrganigramDocument'
import { PioneersDocument } from './PioneersDocument'
import { ProgrammeDocument } from './ProgrammeDocument'
import { PublisherGroupsDocument } from './PublisherGroupsDocument'
import { TableDocument } from './TableDocument'
import { WeekAgendaDocument } from './WeekAgendaDocument'

// The printable sheet of a dynamic document, in the look and layout chosen for it: loads its
// typeface, measures with it where the sheet plans its own pages, and draws it.

/** What each sheet prints: the board's own data for that document, as the viewer reads it. */
export type BoardSheetData =
  | { type: typeof DynamicType.Organigram; tree: OrganigramNode[] }
  | { type: typeof DynamicType.PublisherGroups; groups: SheetPublisherGroup[] }
  | { type: typeof DynamicType.Pioneers; pioneers: SheetPioneer[] }
  | { type: typeof DynamicType.EventsList; plan: EventsListPlan }
  | { type: typeof DynamicType.Table; plan: TablePlan }
  | { type: typeof DynamicType.Week; plan: WeekPlan; today: string; text: string }
  | {
      type: typeof DynamicType.Programme
      events: (ProgrammeSheetEvent & { templateId: number | null })[]
      config: ProgrammeDynamicConfig | null
      showServices: boolean
      /** Last week's attendance, when the congregation shows it on the programme. */
      attendance?: AttendanceLineMeeting[] | null
      /** Its duties schedules' titles, its services grouped by them (withServiceSchedules). */
      serviceSchedules?: Record<number, ServiceSchedule>
    }

export interface BoardSheetOptions {
  title: string
  congregationName: string
  /** When the sheet is printed: « À jour au … », in the congregation's timezone. */
  asOf: Date
  timezone: string
}

/** The lines printed under the grid, as the sheet writes them (the changes, the legend, the text block). */
function weekSheetTailOf(data: { plan: WeekPlan; today: string; text: string }): WeekSheetTail {
  const dates = weekDateLabels(data.today, getLocale())
  return {
    changes: data.plan.changes.map(change => changeText(change, dates)),
    legend: legendLines().map(line => line.text),
    text: textBlockOf(data.text).flatMap(block => (block.kind === 'list' ? block.items : [block.text])),
  }
}

function layoutOf<T extends DynamicType>(type: T, appearance: BoardAppearance): BoardLayout<T> {
  return isBoardLayout(type, appearance.layout) ? appearance.layout : BOARD_LAYOUTS[type][0]
}

export async function buildBoardSheet(
  data: BoardSheetData,
  appearance: BoardAppearance,
  options: BoardSheetOptions,
): Promise<ReactElement<DocumentProps>> {
  const measurer = await loadBoardPdfTypeface(appearance.typeface)
  const asOf = formatEventDate(options.asOf, options.timezone, getLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  const common = {
    title: options.title,
    congregationName: options.congregationName,
    asOf,
    typeface: appearance.typeface,
    accentColor: BOARD_ACCENT_COLOR[appearance.accent],
  }

  switch (data.type) {
    case DynamicType.Organigram: {
      const layout = layoutOf(data.type, appearance)
      const fit = fitOrganigramSheet({ tree: data.tree, layout, measurer })
      return (
        <OrganigramDocument {...common} tree={data.tree} layout={layout} size={fit.size} labelLines={fit.labelLines} />
      )
    }
    case DynamicType.PublisherGroups: {
      const plan = fitGroupsSheet(layoutOf(data.type, appearance), data.groups, measurer)
      return <PublisherGroupsDocument {...common} plan={plan} />
    }
    case DynamicType.Pioneers: {
      const layout = layoutOf(data.type, appearance)
      const month = auxiliaryMonthLabel(options.asOf, options.timezone)
      return (
        <PioneersDocument {...common} plan={fitPioneersSheet(layout, data.pioneers, measurer, month)} layout={layout} />
      )
    }
    case DynamicType.EventsList: {
      const choices = eventsListChoicesOf(appearance.options as Partial<Record<string, unknown>>)
      const rows = data.plan.rows.filter(row => !row.restricted)
      const shape = resolveEventsListShape(choices.shape, printedCountOf(data.plan.rows))
      const sheet = fitEventsListSheet({
        rows,
        shape,
        dateBlock: choices.dateBlock,
        text: data.plan.text,
        measurer,
        continued: heading => m.board_events_list_continued({ heading }),
      })
      return <EventsListDocument {...common} sheet={sheet} shape={shape} dateBlock={choices.dateBlock} />
    }
    case DynamicType.Table: {
      // The table prints what is printable, and sets its text at the largest size that keeps it on the fewest pages.
      const plan = printablePlan(data.plan)
      const chips = (appearance.options as { dates?: unknown }).dates === 'chips'
      return <TableDocument {...common} plan={plan} layout={fitTableSheet(plan, measurer)} chips={chips} />
    }
    case DynamicType.Week:
      return (
        <WeekAgendaDocument
          {...common}
          plan={data.plan}
          today={data.today}
          locale={getLocale()}
          text={data.text}
          layout={weekLayoutOf(appearance.options as Partial<Record<string, string>>)}
          size={fitWeekSheetSize(data.plan, weekSheetTailOf(data), measurer)}
        />
      )
    case DynamicType.Programme: {
      // The board document's own template choices: which templates print parts and services.
      const { configMap, groupBy } = programmePdfOptions(data)
      const units = programmeUnits(data.events, configMap, groupBy, data.serviceSchedules)
      const attendance = sheetShowsAttendance({
        events: data.events,
        groupBy,
        asOf: options.asOf,
        timeZone: options.timezone,
      })
        ? data.attendance
        : null
      const attendanceText = attendance
        ? m.board_programme_attendance({
            meetings: attendanceLineItems(attendance, getLocale(), (day, total) =>
              m.board_programme_attendance_item({ day, total }),
            ),
          })
        : null
      const fit = fitProgrammeSheet({ units, attendanceText, timezone: options.timezone, measurer })
      return (
        <ProgrammeDocument
          {...common}
          units={units}
          fit={fit}
          attendanceText={attendanceText}
          timezone={options.timezone}
        />
      )
    }
    default: {
      // Every dynamic type has a sheet: a new type must get one here before it compiles.
      const unhandled: never = data
      return unhandled
    }
  }
}
