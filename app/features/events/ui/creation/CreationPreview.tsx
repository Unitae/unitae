import { DateChip, Panel } from '@unitae/ui'

import * as m from '~/i18n/paraglide/messages'
import { isCalendarDay } from '~/shared/utils/calendar-day'

import { chipDay, chipMonth, shortDate } from './creation-labels'
import type { ProgrammeCreationState } from './use-programme-creation'

/** The last day whole days run to, when it comes after the first: « Autre évènement »'s, or the kind's; null otherwise. */
function lastDayOf(state: ProgrammeCreationState, day: string | null): string | null {
  if (day == null) return null
  const freeform = state.choice === 'freeform'
  const last = freeform ? (state.span === 'days' ? state.lastDay : '') : state.kindLastDay
  return isCalendarDay(last) && last > day ? last : null
}

/** The event the page will create, and where it goes next. */
export function SinglePreview({ state }: { state: ProgrammeCreationState }) {
  const freeform = state.choice === 'freeform'
  const template = state.template
  const name = freeform ? state.name.trim() || m.programs_new_freeform_name() : template?.name
  const day = isCalendarDay(state.day) ? state.day : null
  const lastDay = lastDayOf(state, day)

  return (
    <Panel title={m.programs_new_preview_title()}>
      {name == null ? (
        <p className="px-4 py-3 text-muted-foreground text-sm">{m.programs_new_pick_template()}</p>
      ) : (
        <>
          <p className="border-border border-b px-4 py-3 font-semibold text-base">
            {template != null && template.schedules.length > 0
              ? `${m.programs_new_count({ count: 1 })} · ${m.programs_new_schedules({ count: template.schedules.length })}`
              : m.programs_new_count({ count: 1 })}
          </p>
          <div className="flex min-h-12 items-center gap-2.5 border-border border-b px-4 py-1.5">
            {day != null && <DateChip month={chipMonth(day)} day={chipDay(day)} />}
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium text-sm">{name}</span>
              {day != null && (
                <span className="text-faint text-xs tabular-nums">
                  {lastDay != null ? `${shortDate(day)} → ${shortDate(lastDay)}` : shortDate(day)}
                  {template != null && !template.wholeDays && state.startTime !== '' && ` · ${state.startTime}`}
                </span>
              )}
            </span>
          </div>
          <div className="flex flex-col gap-1.5 px-4 py-3 text-muted-foreground text-sm">
            {freeform ? (
              <p>{m.programs_new_freeform_empty()}</p>
            ) : (
              template != null && template.schedules.length > 0 && <p>{m.programs_new_from_template()}</p>
            )}
            <p>{m.programs_new_then_edit()}</p>
          </div>
        </>
      )}
    </Panel>
  )
}
