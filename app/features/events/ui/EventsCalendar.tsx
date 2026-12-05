import { PeriodStepper } from '@unitae/ui'
import { Link, useSearchParams } from 'react-router'

import { rowsOfTypes } from '~/features/events/model/list-rows-shown'
import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import { calendarWeek, weekCalendar } from '~/features/events/model/week-calendar'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { addDays } from '~/shared/utils/calendar-day'

import { CalendarAgenda } from './CalendarAgenda'
import { CalendarWeekGrid } from './CalendarWeekGrid'
import { weekRange } from './calendar-labels'
import { EventsListFilterChips, EventsListFilters } from './EventsListFilters'
import { TYPE_PARAM, useRememberedTypes } from './use-remembered-types'

const CALENDAR_PATH = '/programs/calendar'

interface EventsCalendarProps {
  /** The week's events as the list reads them, for this reader. */
  events: ProgrammeRowData[]
  /** The groups of each event for groups only, as `[event id, names]`. */
  groups: [number, readonly string[]][]
  /** The week shown, by its Monday. */
  monday: string
  today: string
  /** The congregation's event types, for « Types » and the legend. */
  kinds: { id: number; name: string; color: string }[]
  /** Whose « Types » filter this browser remembers: the list's own. */
  memoryKey: string
  timeZone: string
}

/**
 * The calendar (§6.1, TourB-Calendrier): one week, its events placed by their days and hours, coloured by type, with
 * the list's remembered « Types »; « Aujourd’hui » and the arrows step from week to week. The list stays the place to
 * prepare and publish.
 */
export function EventsCalendar({ events, groups, monday, today, kinds, memoryKey, timeZone }: EventsCalendarProps) {
  const [params] = useSearchParams()
  useRememberedTypes(
    kinds.map(kind => kind.id),
    memoryKey,
  )
  const shown = rowsOfTypes(
    events,
    params.getAll(TYPE_PARAM),
    kinds.map(kind => String(kind.id)),
  )
  const week = weekCalendar(shown, monday, timeZone, new Map(groups))
  // What the grid draws: an event begun the Sunday before is loaded, never drawn.
  const legend = kinds.filter(kind => week.drawn.some(row => row.kind?.id === kind.id))
  // The other weeks keep the types shown in the address.
  const weekHref = (day: string | null) => {
    const next = new URLSearchParams(params)
    if (day == null) next.delete('week')
    else next.set('week', day)
    const search = next.toString()
    return search === '' ? CALENDAR_PATH : `${CALENDAR_PATH}?${search}`
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <EventsListFilters kinds={kinds} />
        <span className="flex-1" />
        <div className="flex items-center gap-1">
          <Button asChild variant="ghost">
            <Link to={weekHref(null)} aria-current={monday === calendarWeek(null, today) ? 'date' : undefined}>
              {m.programs_calendar_today()}
            </Link>
          </Button>
          <PeriodStepper
            label={weekRange(monday)}
            previous={{ label: m.programs_calendar_previous_week(), href: weekHref(addDays(monday, -7)) }}
            next={{ label: m.programs_calendar_next_week(), href: weekHref(addDays(monday, 7)) }}
            renderLink={({ href, ...props }) => <Link to={href} {...props} />}
            labelWidth={200}
          />
        </div>
      </div>
      <EventsListFilterChips kinds={kinds} />
      <ul className="text-muted-foreground m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-sm">
        {legend.map(kind => (
          <li key={kind.id} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ backgroundColor: kind.color }} />
            {kind.name}
          </li>
        ))}
        <li className="text-faint">{m.programs_calendar_legend_marks()}</li>
      </ul>
      {week.drawn.length === 0 && <p className="text-muted-foreground m-0 text-sm">{m.programs_calendar_empty()}</p>}
      {/* Below a tablet's width, the days one under the other (8b-2); both rendered, so nothing differs at hydration. */}
      <div className="max-md:hidden">
        <CalendarWeekGrid week={week} today={today} timeZone={timeZone} />
      </div>
      {week.drawn.length > 0 && (
        <div className="md:hidden">
          <CalendarAgenda week={week} today={today} timeZone={timeZone} />
        </div>
      )}
    </div>
  )
}
