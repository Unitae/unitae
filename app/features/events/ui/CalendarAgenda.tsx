import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import { agendaDays, type WeekCalendar } from '~/features/events/model/week-calendar'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { formatEventTime } from '~/shared/utils/event-time'
import { cn } from '~/shared/utils/utils'

import { details, frame, Opener } from './CalendarBlock'
import { dayLabel } from './calendar-labels'

/**
 * The week on a phone (user, 2026-12-04): its days one under the other, only those holding something, today named;
 * each day's events of whole days first, then its events by hour. A row says its hours, its name, then its groups and
 * state, with the grid's marks (dashed, grey) and the same menu for events for groups merged.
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
              <span className="text-muted-foreground">{dayLabel(day, { weekday: 'short' })}</span>
              <span className={cn('text-base font-semibold', day === today && 'text-brand-text')}>
                {dayLabel(day, { day: 'numeric' })}
              </span>
              {day === today && <span className="text-faint text-xs">{m.programs_calendar_today()}</span>}
            </h2>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {whole.map(block => (
                <li key={block.row.id}>
                  <AgendaRow block={block} />
                </li>
              ))}
              {timed.map(block => (
                <li key={block.row.id}>
                  <AgendaRow
                    block={block}
                    hours={`${formatEventTime(block.row.startDate, timeZone, locale)}–${formatEventTime(block.row.endDate, timeZone, locale)}`}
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

/** One event (or events for groups merged) on a row a thumb can reach: its hours, its name, then what follows. */
function AgendaRow({
  block,
  hours,
}: {
  block: Parameters<typeof details>[0] & { row: ProgrammeRowData }
  hours?: string
}) {
  const rest = details(block)
  const { className, style } = frame(block.row, block.marks)
  return (
    <Opener
      together={block.together}
      label={[block.row.name, ...(hours == null ? [] : [hours]), ...rest].join(', ')}
      className={cn(className, 'flex min-h-11 w-full items-center gap-2 px-3 py-2 text-sm')}
      style={style}
    >
      {hours != null && <span className="text-muted-foreground shrink-0 tabular-nums">{hours}</span>}
      {/* The name on its line, what follows under it: neither cut short by the other on a narrow screen. */}
      <span className="flex min-w-0 flex-col">
        <span className="text-foreground truncate font-medium">{block.row.name}</span>
        {rest.length > 0 && <span className="text-muted-foreground truncate text-xs">{rest.join(' · ')}</span>}
      </span>
    </Opener>
  )
}
