import type { SpeakerSort, SpeakerView, speakerCounts } from '~/features/speakers/model/speaker-directory'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '~/shared/ui/dropdown-menu'
import { FiltersPopover } from '~/shared/ui/filters/FiltersPopover'
import type { FilterField } from '~/shared/ui/filters/filter-fields'
import { QuickViews } from '~/shared/ui/QuickViews'
import { SearchInput } from '~/shared/ui/SearchInput'

export const SORTS: SpeakerSort[] = ['name', 'last-visit', 'next-visit']
export const SORT_LABEL: Record<SpeakerSort, () => string> = {
  name: m.external_speakers_sort_name,
  'last-visit': m.external_speakers_sort_last_visit,
  'next-visit': m.external_speakers_sort_next_visit,
}

/** The list's filters, each kept in the address under its own name. */
export function filterFields(): FilterField[] {
  return [
    {
      param: 'record',
      label: m.external_speakers_filter_record(),
      allLabel: m.external_speakers_filter_record_all(),
      options: [{ value: 'incomplete', label: m.external_speakers_filter_record_incomplete() }],
    },
    {
      param: 'list',
      label: m.external_speakers_filter_list(),
      allLabel: m.external_speakers_filter_list_all(),
      options: [{ value: 'stale', label: m.external_speakers_filter_list_stale() }],
    },
    {
      param: 'visits',
      label: m.external_speakers_filter_visits(),
      allLabel: m.external_speakers_filter_visits_all(),
      options: [
        { value: 'never', label: m.external_speakers_filter_visits_never() },
        { value: 'soon', label: m.external_speakers_filter_visits_soon() },
      ],
    },
  ]
}

export function SpeakerDirectoryToolbar({
  view,
  sort,
  counts,
  fields,
  setParam,
}: {
  view: SpeakerView
  sort: SpeakerSort
  counts: ReturnType<typeof speakerCounts>
  fields: FilterField[]
  setParam: (name: string, value: string | null) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-56 flex-1 sm:max-w-80">
        <SearchInput placeholder={m.external_speakers_search_placeholder()} />
      </div>
      <QuickViews
        label={m.external_speakers_views_label()}
        value={view}
        onChoose={next => setParam('view', next === 'list' ? null : next)}
        views={[
          { value: 'list', label: m.external_speakers_view_on_list(), count: counts.onList },
          { value: 'retired', label: m.external_speakers_view_retired(), count: counts.retired },
        ]}
      />
      <FiltersPopover fields={fields} />
      <span className="flex-1" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm">
            {m.external_speakers_sort_label({ by: SORT_LABEL[sort]() })}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={sort} onValueChange={next => setParam('sort', next === 'name' ? null : next)}>
            {SORTS.map(each => (
              <DropdownMenuRadioItem key={each} value={each}>
                {SORT_LABEL[each]()}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
