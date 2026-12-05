import { formatDays } from '~/features/events/model/event-days'
import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import { agendaDays, type BandBlock, type TimedBlock, type WeekCalendar } from '~/features/events/model/week-calendar'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { formatEventDate, formatEventTime } from '~/shared/utils/event-time'
import { cn } from '~/shared/utils/utils'

import { details, frame, Opener } from './CalendarBlock'
import { dayLabel } from './calendar-labels'

const LONG_DAY = { weekday: 'long', day: 'numeric', month: 'long' } as const
const SHORT_DAY = { weekday: 'short', day: 'numeric', month: 'short' } as const

/**
 * The week on a phone (user, 2026-12-04): its days one under the other, only those holding something, today named;
 * each day's events of whole days first, then its events by hour. A row says its hours (its days, for an event of
 * several), its name, then its groups and state, with the grid's marks (dashed, grey) and the same menu for events for
 * groups merged. An event of whole days shows once, on its first day in the week, with its days.
 */
export function CalendarAgenda({
  week,
  today,
  timeZone,
}: {
  week: WeekCalendar<ProgrammeRowData>
  today: string
  timeZone: string
}) {
  const locale = getLocale()
  return (
    <div className="flex flex-col gap-4">
      {agendaDays(week).map(({ day, whole, timed }) => {
        const headingId = `calendar-agenda-${day}`
        return (
          <section key={day} aria-labelledby={headingId} className="flex flex-col gap-1.5">
            <h2 id={headingId} className="m-0 flex items-baseline gap-1.5 text-sm font-medium">
              <span className="sr-only">{dayLabel(day, LONG_DAY)}</span>
              <span aria-hidden="true" className="text-muted-foreground">
                {dayLabel(day, { weekday: 'short' })}
              </span>
              <span aria-hidden="true" className={cn('text-base font-semibold', day === today && 'text-brand-text')}>
                {dayLabel(day, { day: 'numeric' })}
              </span>
              {day === today && <span className="text-faint text-xs">{m.programs_calendar_today()}</span>}
            </h2>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {whole.map(block => {
                const days = formatDays(block.row.startDate, block.row.endDate, timeZone, locale, SHORT_DAY)
                const oneDay =
                  days === formatDays(block.row.startDate, block.row.startDate, timeZone, locale, SHORT_DAY)
                return (
                  <li key={block.row.id}>
                    <AgendaRow
                      block={block}
                      when={oneDay ? undefined : days}
                      spoken={formatDays(block.row.startDate, block.row.endDate, timeZone, locale, LONG_DAY)}
                    />
                  </li>
                )
              })}
              {timed.map(block => (
                <li key={block.row.id}>
                  <AgendaRow
                    block={block}
                    when={`${formatEventTime(block.row.startDate, timeZone, locale)}–${formatEventTime(block.row.endDate, timeZone, locale)}`}
                    spoken={formatEventDate(block.row.startDate, timeZone, locale, LONG_DAY)}
                  />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/**
 * One event (or events for groups merged) on a row a thumb can reach: when (its hours, or its days), its name, then
 * what follows under the name. Its accessible name also says its day, as the grid's does, for a list of links.
 */
function AgendaRow({
  block,
  when,
  spoken,
}: {
  block: BandBlock<ProgrammeRowData> | TimedBlock<ProgrammeRowData>
  when?: string
  spoken: string
}) {
  const rest = details(block)
  const { className, style } = frame(block.row, block.marks)
  return (
    <Opener
      together={block.together}
      // The spoken day or days first; the hours too for an event of hours, its days being said already otherwise.
      label={[block.row.name, spoken, ...('start' in block && when != null ? [when] : []), ...rest].join(', ')}
      className={cn(className, 'flex min-h-11 w-full items-center gap-2 px-3 py-2 text-sm')}
      style={style}
    >
      {when != null && <span className="text-muted-foreground shrink-0 tabular-nums">{when}</span>}
      {/* The name on its line, what follows under it: neither cut short by the other on a narrow screen. */}
      <span className="flex min-w-0 flex-col">
        <span className="text-foreground truncate font-medium">{block.row.name}</span>
        {rest.length > 0 && <span className="text-muted-foreground truncate text-xs">{rest.join(' · ')}</span>}
      </span>
    </Opener>
  )
}
