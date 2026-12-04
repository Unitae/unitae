import { useSearchParams } from 'react-router'
import type { ListPeriod } from '~/features/events/model/list-period'
import * as m from '~/i18n/paraglide/messages'
import { DateInput } from '~/shared/ui/DateInput'
import { type FilterChip, FilterChipBar } from '~/shared/ui/filters/FilterChipBar'
import { FiltersPopover } from '~/shared/ui/filters/FiltersPopover'
import { activeFilterChips, type FilterField } from '~/shared/ui/filters/filter-fields'

import { formatDays } from './PeriodMenu'
import { TYPE_PARAM } from './use-remembered-types'

type Kinds = { id: number; name: string }[]

const DATE_PARAMS = ['from', 'to'] as const

function typesField(kinds: Kinds): FilterField {
  return {
    param: TYPE_PARAM,
    label: m.programs_filter_types(),
    allLabel: m.programs_filter_types_all(),
    options: kinds.map(kind => ({ value: String(kind.id), label: kind.name })),
    multiple: true,
  }
}

/** « Filtres » on the events list: the types shown (remembered, use-remembered-types) and dates in place of the weeks. */
export function EventsListFilters({ kinds, dates }: { kinds: Kinds; dates: ListPeriod | null }) {
  return (
    <FiltersPopover
      fields={[typesField(kinds)]}
      extra={{ content: <DatesFilter dates={dates} />, params: DATE_PARAMS, active: dates != null }}
    />
  )
}

/** The filters on, under the toolbar: « Types : … » and « Dates : 1 déc. – 31 janv. 2027 ». */
export function EventsListFilterChips({ kinds, dates }: { kinds: Kinds; dates: ListPeriod | null }) {
  const [params] = useSearchParams()
  const chips: FilterChip[] = [
    ...activeFilterChips([typesField(kinds)], params),
    ...(dates == null
      ? []
      : [{ key: 'from', params: DATE_PARAMS, label: m.programs_filter_dates(), value: formatDays(dates) }]),
  ]
  return <FilterChipBar chips={chips} clearParams={[TYPE_PARAM, ...DATE_PARAMS]} />
}

/**
 * From one day to another, in place of the view's weeks; one end alone spans the weeks from it, or up to it. The fields
 * show the days loaded, so a period cut to a year, or one given a single end, says where it really stops.
 */
function DatesFilter({ dates }: { dates: ListPeriod | null }) {
  const [, setParams] = useSearchParams()
  const set = (param: (typeof DATE_PARAMS)[number], value: string | null) =>
    setParams(
      prev => {
        if (value) prev.set(param, value)
        else prev.delete(param)
        prev.delete('weeks')
        return prev
      },
      { replace: true, preventScrollReset: true },
    )
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-1.5 p-0 font-medium text-sm">{m.programs_filter_dates()}</legend>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">{m.programs_filter_dates_from()}</span>
        <DateInput
          aria-label={m.programs_filter_dates_from()}
          value={dates?.from ?? null}
          onChange={value => set('from', value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">{m.programs_filter_dates_to()}</span>
        <DateInput
          aria-label={m.programs_filter_dates_to()}
          value={dates?.to ?? null}
          onChange={value => set('to', value)}
        />
      </div>
    </fieldset>
  )
}
