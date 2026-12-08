import { BOARD_LAYOUTS, type BoardLayout, isBoardLayout } from '~/features/display-board/model/board-appearance'
import { auxiliaryMonthLabel } from '~/features/display-board/model/board-roster'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import {
  eventsListChoicesOf,
  printedCountOf,
  resolveEventsListShape,
} from '~/features/display-board/model/events-list-shape'
import type { ServiceSchedule } from '~/features/display-board/model/programme-sheet.type'
import { weekLayoutOf } from '~/features/display-board/model/week-agenda-sheet'
import type { getDynamicDocumentData } from '~/features/display-board/server/dynamic-documents.server'
import { EventsListView } from './EventsListView'
import { OrganigramChartView } from './OrganigramChartView'
import { OrganigramView } from './OrganigramView'
import { PioneersView } from './PioneersView'
import { ProgrammeView } from './ProgrammeView'
import { PublisherGroupsView } from './PublisherGroupsView'
import { TableView } from './TableView'
import { WeekAgendaView } from './WeekAgendaView'

// A dynamic document's content on the board screen, in the layout chosen for it.

// A programme's comes with its duties schedules' titles (withServiceSchedules).
type DocumentData = NonNullable<Awaited<ReturnType<typeof getDynamicDocumentData>>> & {
  serviceSchedules?: Record<number, ServiceSchedule>
}

function layoutOf<T extends DynamicType>(type: T, layout: string | undefined): BoardLayout<T> {
  return isBoardLayout(type, layout) ? layout : BOARD_LAYOUTS[type][0]
}

export function DynamicDocumentView({
  data,
  layout,
  options,
  now,
  timeZone,
}: {
  data: DocumentData
  layout: string | undefined
  /** The layout options the document is stored with: a missing one reads as its default. */
  options?: Partial<Record<string, unknown>>
  /** When the document is read, from the server, so the month and the current week agree with the sheet. */
  now: Date
  timeZone: string
}) {
  switch (data.type) {
    case DynamicType.Organigram:
      return layoutOf(data.type, layout) === 'chart' ? (
        <OrganigramChartView tree={data.tree} />
      ) : (
        <OrganigramView tree={data.tree} />
      )
    case DynamicType.PublisherGroups:
      return <PublisherGroupsView groups={data.groups} layout={layoutOf(data.type, layout)} />
    case DynamicType.Pioneers:
      return (
        <PioneersView
          pioneers={data.pioneers}
          layout={layoutOf(data.type, layout)}
          auxiliaryMonth={auxiliaryMonthLabel(new Date(now), timeZone)}
        />
      )
    case DynamicType.EventsList:
      return (
        <EventsListView
          plan={data.plan}
          shape={resolveEventsListShape(eventsListChoicesOf(options ?? {}).shape, printedCountOf(data.plan.rows))}
          dateBlock={eventsListChoicesOf(options ?? {}).dateBlock}
        />
      )
    case DynamicType.Table:
      return <TableView plan={data.plan} />
    case DynamicType.Week:
      return <WeekAgendaView doc={data} layout={weekLayoutOf(options)} />
    case DynamicType.Programme:
      return (
        <ProgrammeView
          events={data.events}
          showServices={data.showServices}
          config={data.config}
          now={now}
          timeZone={timeZone}
          attendance={data.attendance}
          serviceSchedules={data.serviceSchedules}
        />
      )
    default:
      return null
  }
}
