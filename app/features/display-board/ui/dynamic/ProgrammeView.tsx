import { Calendar, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { type AttendanceLineMeeting, attendanceLineItems } from '~/features/display-board/model/attendance-line'
import type { ProgrammeDynamicConfig } from '~/features/display-board/model/dynamic-document.type'
import { programmePdfOptions } from '~/features/display-board/model/programme-pdf-options'
import { formatMeetingDate, type ProgrammeUnit, programmeUnits } from '~/features/display-board/model/programme-sheet'
import type { ServiceSchedule } from '~/features/display-board/model/programme-sheet.type'
import { programmeWeeks } from '~/features/display-board/model/programme-weeks'
import type { DutyHolder } from '~/features/events'
import { groupPartsBySlot, sectionColor } from '~/features/events'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { EmptyState } from '~/shared/ui/EmptyState'
import { usePersistedState } from '~/shared/ui/hooks/use-persisted-state'
import { dayOf } from '~/shared/utils/calendar-day'
import { cn } from '~/shared/utils/utils'
import { BoardHolderName, BoardPersonName } from './BoardPersonName'
import { DocLink, useBoardReading } from './board-reading'
import { type PartAssignment, PartRow, TrackedPart } from './ProgrammeRows'

// The board's programme on screen, composed as its printed sheet: each meeting under a rule, its
// date and kind on one line, each part with its people at the right, the workbook's section
// colours on their labels, the services underneath. It opens on the week under way, the weeks
// already over folded above it, and shares the sheet's own pipeline (`programmeUnits`,
// `formatMeetingDate`, `groupPartsBySlot`) so the two never disagree on what a meeting shows.

interface Person {
  id: number
  firstname: string | null
  lastname: string | null
  anonymizedAt: Date | null
}

interface ProgrammeEvent {
  id: number
  name: string
  startDate: Date
  templateId: number | null
  template?: { name: string } | null
  /** For some only: on its reader's screen, never on paper. */
  restricted?: boolean
  eventParts: PartAssignment[]
  eventServiceParts?: { id: number; name: string; assignee?: Person | null; holder?: DutyHolder }[]
}

export interface ProgrammeViewData {
  events: ProgrammeEvent[]
  showServices: boolean
  config: ProgrammeDynamicConfig | null
  /** When the programme is read, from the server: the week under way and the past meetings follow it. */
  now: Date
  timeZone: string
  /** Last week's attendance, when the congregation shows it on the programme: a line under the week under way. */
  attendance?: AttendanceLineMeeting[] | null
  /** The meetings' duties schedules' titles, their services grouped by them (withServiceSchedules). */
  serviceSchedules?: Record<number, ServiceSchedule>
}

type Unit = ProgrammeUnit<ProgrammeEvent>

/** « 9 nov. » for the week rail, « 9 novembre » for the week's heading. */
function mondayLabel(monday: string, month: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month, timeZone: 'UTC' }).format(
    new Date(`${monday}T12:00:00Z`),
  )
}

/**
 * The services in two columns; under a meeting's parts they fold away, a choice the reader's browser
 * keeps. A search opens them, so every name it counts is in sight, and paper always prints them.
 */
function Services({
  services,
  hasParts,
  title,
}: {
  services: NonNullable<ProgrammeEvent['eventServiceParts']>
  hasParts: boolean
  /** The duties schedule's, when the meeting holds several; « Services » otherwise. */
  title?: string
}) {
  const { query } = useBoardReading()
  const [collapsed, setCollapsed] = usePersistedState('programme-services-collapsed', false)
  const label =
    title == null
      ? m.board_viewer_services_label({ count: String(services.length) })
      : m.board_viewer_schedule_services_label({ name: title, count: String(services.length) })
  const folded = hasParts && collapsed && query == null
  return (
    <div className="mt-3 flex flex-col">
      {hasParts ? (
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!folded}
          disabled={query != null}
          className="text-muted-foreground flex items-center gap-1 self-start text-sm font-bold"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn('size-4 transition-transform print:hidden', !folded && 'rotate-90')}
          />
          {label}
        </button>
      ) : (
        <p className="text-muted-foreground text-sm font-bold">{label}</p>
      )}
      <div className={cn('grid gap-x-8 sm:grid-cols-2', folded && 'hidden print:grid')}>
        {services.map(service => (
          <div
            key={service.id}
            // A long text wraps beside its service's name, as on paper, rather than cover it.
            className="border-border grid grid-cols-[minmax(0,1fr)_fit-content(60%)] items-baseline gap-x-3 border-b py-1 text-sm"
          >
            <span className="text-muted-foreground">{service.name}</span>
            {service.holder ? (
              <BoardHolderName holder={service.holder} />
            ) : service.assignee ? (
              <BoardPersonName person={service.assignee} />
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function Meeting({ unit, past, timeZone }: { unit: Unit; past: boolean; timeZone: string }) {
  const { reader } = useBoardReading()
  const date = formatMeetingDate(unit.event.startDate, timeZone)
  return (
    <section
      className={cn(
        'border-foreground flex flex-col border-t-[1.5px] pt-2',
        past && 'opacity-55 print:opacity-100',
        unit.event.restricted === true && 'print:hidden',
      )}
    >
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 className="text-xl leading-snug font-bold">
          {reader?.canViewPrograms ? (
            <DocLink to={`/programs/events/${unit.event.id}`} title={m.board_viewer_open_programme()}>
              {date}
            </DocLink>
          ) : (
            date
          )}
        </h3>
        {past && <span className="text-muted-foreground text-sm print:hidden">{m.board_programme_past()}</span>}
        <span className="text-muted-foreground ml-auto text-sm">{unit.event.name}</span>
      </div>
      {unit.showParts &&
        groupPartsBySlot(unit.event.eventParts).map(group => (
          <div key={`${group.section}-${group.slots[0]?.parts[0]?.id ?? 0}`} className="flex flex-col">
            {group.section !== '' && (
              <p className="mt-3 text-sm font-bold" style={{ color: sectionColor(group.section) }}>
                {group.section}
              </p>
            )}
            {group.slots.map(slot =>
              slot.parts.length === 1 ? (
                <PartRow key={slot.parts[0].id} part={slot.parts[0]} />
              ) : (
                <TrackedPart key={slot.parts[0].id} parts={slot.parts} />
              ),
            )}
          </div>
        ))}
      {/* Schedule by schedule when the meeting holds several, each under its title. */}
      {unit.serviceGroups.map((group, index) => (
        <Services
          key={group.services[0]?.id ?? index}
          services={group.services}
          hasParts={unit.showParts}
          title={
            unit.serviceGroups.length > 1 || group.title != null
              ? (group.title ?? m.board_programme_services_title())
              : undefined
          }
        />
      ))}
    </section>
  )
}

/** The week rail: a link per week, the one under way in ink and underlined; a folded week unfolds first. */
function WeekRail({
  weeks,
  onOpenPast,
}: {
  weeks: { monday: string; current: boolean; past: boolean }[]
  onOpenPast: () => void
}) {
  const go = (monday: string, past: boolean) => {
    if (past) onOpenPast()
    requestAnimationFrame(() => document.getElementById(`week-${monday}`)?.scrollIntoView({ block: 'start' }))
  }
  return (
    <nav
      aria-label={m.board_programme_weeks_label()}
      className="border-border bg-background/95 sticky top-0 z-10 flex gap-x-4 gap-y-1 overflow-x-auto border-b py-2 font-sans text-sm whitespace-nowrap backdrop-blur-sm md:flex-wrap print:hidden"
    >
      {weeks.map(week => (
        <a
          key={week.monday}
          href={`#week-${week.monday}`}
          aria-current={week.current ? 'date' : undefined}
          onClick={event => {
            event.preventDefault()
            go(week.monday, week.past)
          }}
          className={cn(
            'hover:text-foreground underline-offset-[6px] hover:underline',
            week.current
              ? 'text-foreground font-semibold underline decoration-2'
              : week.past
                ? 'text-muted-foreground/80'
                : 'text-muted-foreground',
          )}
        >
          {mondayLabel(week.monday, 'short')}
        </a>
      ))}
    </nav>
  )
}

export function ProgrammeView({
  events,
  showServices,
  config,
  now,
  timeZone,
  attendance,
  serviceSchedules,
}: ProgrammeViewData) {
  const { query } = useBoardReading()
  const [showPast, setShowPast] = useState(false)

  if (events.length === 0) {
    return (
      <EmptyState
        icon={Calendar}
        title={m.board_dynamic_programme_empty_title()}
        description={m.board_dynamic_programme_empty_description()}
      />
    )
  }

  const { configMap, groupBy } = programmePdfOptions({ events, config, showServices })
  const units = programmeUnits(events, configMap, groupBy, serviceSchedules)
  const today = dayOf(new Date(now), timeZone)
  const isPast = (unit: Unit) => dayOf(unit.event.startDate, timeZone) < today
  // Paper holds the events for everyone only, and no heading over nothing.
  const printed = (unit: Unit) => unit.event.restricted !== true
  const printsTemplate = (templateId: number | null) =>
    units.some(unit => unit.event.templateId === templateId && printed(unit))

  // Grouped by template, the meetings read template by template: no weeks to fold.
  if (groupBy === 'template') {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 pt-4 pb-12 md:px-6">
        {units.map(unit => (
          <div key={unit.event.id} className="flex flex-col gap-3">
            {unit.templateHeading && (
              <h2 className={cn('mt-4 text-2xl font-bold', !printsTemplate(unit.event.templateId) && 'print:hidden')}>
                {unit.templateHeading}
              </h2>
            )}
            <Meeting unit={unit} past={isPast(unit)} timeZone={timeZone} />
          </div>
        ))}
      </div>
    )
  }

  const weeks = programmeWeeks(units, new Date(now), timeZone)
  const pastWeeks = weeks.filter(week => week.past)
  // The weeks already over fold away above the one under way — unless nothing is left after them
  // (a deep link to an old meeting), or a search is looking through everything. Folded, they still
  // print: ⌘P gives the month the PDF gives.
  const foldable = pastWeeks.length > 0 && weeks.some(week => !week.past) && query == null
  const folded = foldable && !showPast
  const pastCount = pastWeeks.reduce((sum, week) => sum + week.units.length, 0)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 pt-2 pb-12 md:px-6">
      {weeks.length > 1 && <WeekRail weeks={weeks} onOpenPast={() => setShowPast(true)} />}
      {foldable && (
        <div className="border-border text-muted-foreground flex items-center gap-3 border-b pb-2 font-sans text-sm print:hidden">
          <span className="flex-1">{m.board_programme_past_meetings({ count: pastCount })}</span>
          <Button variant="ghost" size="sm" onClick={() => setShowPast(!showPast)} aria-expanded={!folded}>
            {folded ? m.board_programme_show_past() : m.board_programme_hide_past()}
          </Button>
        </div>
      )}
      {weeks.map(week => (
        <section
          key={week.monday}
          id={`week-${week.monday}`}
          className={cn(
            'flex scroll-mt-14 flex-col gap-5',
            folded && week.past && 'hidden print:flex',
            !week.units.some(printed) && 'print:hidden',
          )}
        >
          <h2 className="text-muted-foreground flex items-baseline gap-2 font-sans text-sm">
            <span className="text-foreground text-base font-semibold">
              {m.board_programme_week_of({ date: mondayLabel(week.monday, 'long') })}
            </span>
            {week.current && <span>{m.board_programme_this_week()}</span>}
          </h2>
          {week.current && attendance && (
            <p className="text-muted-foreground -mt-3 font-sans text-sm">
              {m.board_programme_attendance({
                meetings: attendanceLineItems(attendance, getLocale(), (day, total) =>
                  m.board_programme_attendance_item({ day, total }),
                ),
              })}
            </p>
          )}
          {week.units.map(unit => (
            <Meeting key={unit.event.id} unit={unit} past={isPast(unit)} timeZone={timeZone} />
          ))}
        </section>
      ))}
    </div>
  )
}
