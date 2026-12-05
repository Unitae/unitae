import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import { SHORTEST_BLOCK_MINUTES, type WeekCalendar } from '~/features/events/model/week-calendar'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { cn } from '~/shared/utils/utils'

import { BandBlockView, TimedBlockView } from './CalendarBlock'
import { dayLabel } from './calendar-labels'

/** One hour of the grid, in pixels. */
const HOUR_HEIGHT = 48
const MINUTE_HEIGHT = HOUR_HEIGHT / 60

function hourLabel(hour: number): string {
  return new Date(Date.UTC(2000, 0, 1, hour)).toLocaleTimeString(getLocale(), {
    timeZone: 'UTC',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * The week as a grid (§6.1, TourB-Calendrier): the days across with today's number in the accent, the events of whole
 * days in a band under them, then the hours down the side with each day's events at their hours. Shown from a tablet's
 * width (a phone has CalendarAgenda); narrower than its columns need, it scrolls sideways within its frame, never the page.
 */
export function CalendarWeekGrid({
  week,
  today,
  timeZone,
}: {
  week: WeekCalendar<ProgrammeRowData>
  today: string
  timeZone: string
}) {
  const { days, band, lanes, timed, hours } = week
  const height = (hours.to - hours.from) * HOUR_HEIGHT
  const offset = (minutes: number) => (minutes - hours.from * 60) * MINUTE_HEIGHT
  const blockHeight = (block: { start: number; end: number }) =>
    Math.max(block.end - block.start, SHORTEST_BLOCK_MINUTES) * MINUTE_HEIGHT
  const hourMarks = Array.from({ length: hours.to - hours.from }, (_, index) => hours.from + index)

  return (
    <div className="border-border bg-surface overflow-x-auto rounded-lg border">
      <div className="grid min-w-[40rem] grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]">
        <div className="border-border border-b" />
        {days.map(day => (
          <div
            key={day}
            aria-hidden="true"
            className="border-border flex items-baseline gap-1.5 border-b border-l px-2.5 py-2 text-sm"
          >
            <span className="text-muted-foreground">{dayLabel(day, { weekday: 'short' })}</span>
            <span className={cn('text-lg font-semibold', day === today && 'text-brand-text')}>
              {dayLabel(day, { day: 'numeric' })}
            </span>
          </div>
        ))}

        {lanes > 0 && (
          <>
            <div className="border-border text-faint border-b px-1.5 pt-2 text-xs">
              {m.programs_calendar_whole_days()}
            </div>
            <div
              className="border-border col-span-7 grid grid-cols-7 gap-y-1 border-b py-1.5"
              style={{ gridTemplateRows: `repeat(${lanes}, auto)` }}
            >
              {band.map(block => (
                <BandBlockView key={block.row.id} block={block} timeZone={timeZone} />
              ))}
            </div>
          </>
        )}

        <div aria-hidden="true" className="relative" style={{ height }}>
          {hourMarks.map(hour => (
            <span
              key={hour}
              className="text-faint absolute right-1.5 text-xs tabular-nums"
              style={{ top: Math.max(offset(hour * 60) - 7, 2) }}
            >
              {hourLabel(hour)}
            </span>
          ))}
        </div>
        {days.map((day, index) => (
          // Each day a list of its events, named by the day.
          <ul
            key={day}
            aria-label={dayLabel(day, { weekday: 'long', day: 'numeric', month: 'long' })}
            className={cn('border-border relative m-0 list-none border-l p-0', day === today && 'bg-subtle')}
            style={{
              height,
              backgroundImage: 'linear-gradient(var(--color-border) 1px, transparent 1px)',
              backgroundSize: `100% ${HOUR_HEIGHT}px`,
            }}
          >
            {(timed[index] ?? []).map(block => (
              <li key={block.row.id}>
                <TimedBlockView
                  block={block}
                  // A short block near midnight is drawn up from the grid's end rather than past it.
                  top={Math.min(offset(block.start) + 1, height - blockHeight(block))}
                  height={blockHeight(block) - 2}
                  timeZone={timeZone}
                />
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  )
}
