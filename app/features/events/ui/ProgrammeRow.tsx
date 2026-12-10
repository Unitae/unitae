import { Plus, Repeat } from 'lucide-react'
import { Link } from 'react-router'

import { formatDays } from '~/features/events/model/event-days'
import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import { WORKBOOK_PROPOSAL_PARAM } from '~/features/events/model/workbook-planning.type'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Checkbox } from '~/shared/ui/checkbox'
import { openRowOnClick } from '~/shared/ui/row-click'
import { formatEventDate, formatEventTime } from '~/shared/utils/event-time'
import { cn } from '~/shared/utils/utils'

import { ROW_REVEAL } from './ProgrammeRows'
import { ScheduleChipView } from './ScheduleChipView'

const PROGRAMME_CELL = 'h-11 border-border border-b px-3.5'
export const WIDE_ONLY = 'max-md:hidden'

interface ProgrammeRowProps {
  programme: ProgrammeRowData
  selectionColumn: boolean
  selected: boolean
  onToggle: (id: number) => void
  timeZone: string
}

/** « jeu. 3 · 19:00 », or « lun. 30 → dim. 6 » for whole days. */
function when(programme: ProgrammeRowData, timeZone: string): string {
  const short = { weekday: 'short', day: 'numeric' } as const
  if (programme.allDay) return formatDays(programme.startDate, programme.endDate, timeZone, getLocale(), short)
  const day = formatEventDate(programme.startDate, timeZone, getLocale(), short)
  const time = formatEventTime(programme.startDate, timeZone)
  return time === '00:00' ? day : `${day} · ${time}`
}

/**
 * An event on one line (TourB-Liste): its day and time, its kind's colour, its name with the repeat marker, and a chip
 * for each schedule the reader sees; « Ajouter un planning » on an event holding none. Events of whole days lead their
 * week on a light ground. Its name opens the event; on a phone it takes two lines and no box.
 */
export function ProgrammeRow({ programme, selectionColumn, selected, onToggle, timeZone }: ProgrammeRowProps) {
  const date = when(programme, timeZone)
  const selectable = programme.canEdit || programme.canRelease || programme.canUnrelease
  // The kind is said only where the name does not already say it (« Repas de fin d’année », Autre évènement).
  const kindName = programme.kind != null && programme.kind.name !== programme.name ? programme.kind.name : null

  return (
    <tr
      onClick={openRowOnClick}
      className={cn(
        'group group/row relative cursor-pointer transition-colors duration-(--u-duration-fast)',
        selected ? 'bg-selected' : programme.allDay ? 'bg-subtle hover:bg-hover' : 'hover:bg-hover',
      )}
    >
      {selectionColumn && (
        <td className={cn(PROGRAMME_CELL, WIDE_ONLY, 'relative z-10 w-9 pr-0')}>
          {selectable && (
            <Checkbox
              aria-label={m.programs_select_one({ name: programme.name, date })}
              checked={selected}
              onCheckedChange={() => onToggle(programme.id)}
            />
          )}
        </td>
      )}
      <td className={cn(PROGRAMME_CELL, 'max-md:h-auto max-md:py-2.5')}>
        <div className="flex min-w-0 items-center gap-3 max-md:flex-col max-md:items-start max-md:gap-1">
          <span className="w-32 shrink-0 whitespace-nowrap text-muted-foreground tabular-nums max-md:order-2 max-md:w-auto max-md:text-sm">
            {date}
          </span>
          <Link
            to={`/programs/events/${programme.id}`}
            data-row-primary
            className="flex min-w-0 items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {programme.kind && (
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: programme.kind.color }}
              />
            )}
            <span className="truncate font-medium">{programme.name}</span>
            {programme.repeated && (
              <Repeat aria-label={m.programs_repeated()} role="img" className="size-3.5 shrink-0 text-faint" />
            )}
            {kindName && <span className="truncate text-faint text-xs max-md:hidden">{kindName}</span>}
          </Link>
          {/* On a phone, the chips go under the day. */}
          <span className="order-3 md:hidden">
            <Chips programme={programme} date={date} />
          </span>
        </div>
      </td>
      <td className={cn(PROGRAMME_CELL, WIDE_ONLY)}>
        <Chips programme={programme} date={date} />
      </td>
    </tr>
  )
}

function Chips({ programme, date }: { programme: ProgrammeRowData; date: string }) {
  if (programme.schedules.length === 0 && !programme.canAddSchedule && programme.workbook == null) return null
  return (
    <span className="flex flex-wrap items-center justify-end gap-1.5 max-md:justify-start">
      {programme.schedules.map(chip => (
        <ScheduleChipView key={chip.id} chip={chip} />
      ))}
      {programme.workbook != null && (
        <Link
          to={`/programs/events/${programme.id}/schedules/${programme.workbook.scheduleId}/edit?${WORKBOOK_PROPOSAL_PARAM}=1`}
          aria-label={
            programme.workbook.state === 'validate'
              ? m.programs_list_workbook_validate_aria({ name: programme.name, date })
              : m.programs_list_workbook_fill_aria({ name: programme.name, date })
          }
          className={cn(
            'relative z-10 inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 text-muted-foreground text-xs outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
            // Asked for by the congregation, so always there; « Remplir avec le cahier » is revealed on hover.
            programme.workbook.state === 'fill' && ROW_REVEAL,
          )}
        >
          {programme.workbook.state === 'validate'
            ? m.programs_list_workbook_validate()
            : m.programs_list_workbook_fill()}
        </Link>
      )}
      {programme.canAddSchedule && (
        <Link
          to={`/programs/events/${programme.id}`}
          aria-label={m.programs_list_add_schedule_aria({ name: programme.name, date })}
          className="relative z-10 inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-md border border-border border-dashed px-2 text-muted-foreground text-xs outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus aria-hidden="true" className="size-3" />
          {m.programs_schedule_add()}
        </Link>
      )}
    </span>
  )
}
