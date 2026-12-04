import { CalendarDays, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { type ListView, type ListWindow, moreWeeks, WEEKS_STEP } from '~/features/events/model/list-window'
import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { EmptyState } from '~/shared/ui/EmptyState'
import { QuickViews } from '~/shared/ui/QuickViews'
import { SearchInput } from '~/shared/ui/SearchInput'

import { EventsListFilterChips, EventsListFilters } from './EventsListFilters'
import { formatDay } from './PeriodMenu'
import { ProgrammeBulkActions } from './ProgrammeBulkActions'
import { ProgrammeWeekTable } from './ProgrammeWeekTable'
import { matchesName, periodWeeks, weekOf } from './period-weeks'
import { TYPE_PARAM, useRememberedTypes } from './use-remembered-types'
import { WeeksHint } from './WeeksHint'

interface ProgrammeListProps {
  programmes: ProgrammeRowData[]
  window: ListWindow
  /** The congregation's event types, for « Types ». */
  kinds: { id: number; name: string; color: string }[]
  /** Whose filter this browser remembers. */
  memoryKey: string
  /** Whether the reader would see any event at all, in any period. */
  hasAnyProgramme: boolean
  canCreate: boolean
  timeZone: string
  now: Date
}

const IN_VIEW: Record<ListView, (row: ProgrammeRowData) => boolean> = {
  upcoming: row => !row.over,
  prepare: row => row.toPrepare,
  past: row => row.over,
}

/**
 * The events, week by week (D64, D66; TourB-Liste): « À venir », « À préparer » and « Passés » over eight weeks with
 * « Afficher plus », or over the dates « Filtres » sets; every type unless the reader's remembered « Types » says
 * otherwise; the search narrows the weeks shown, and says how far they go. Rows the reader may act on can be selected
 * on a wide screen.
 */
export function ProgrammeList({
  programmes,
  window,
  kinds,
  memoryKey,
  hasAnyProgramme,
  canCreate,
  timeZone,
  now,
}: ProgrammeListProps) {
  const [params, setParams] = useSearchParams()
  const [picked, setPicked] = useState<Set<number>>(new Set())
  useRememberedTypes(
    kinds.map(kind => kind.id),
    memoryKey,
  )
  const query = params.get('q') ?? ''
  const types = params.getAll(TYPE_PARAM)
  const shown = programmes.filter(
    row =>
      IN_VIEW[window.view](row) &&
      (types.length === 0 || (row.kind != null && types.includes(String(row.kind.id)))) &&
      (matchesName(row.name, query) || (row.kind != null && matchesName(row.kind.name, query))),
  )
  const selected = shown.filter(row => picked.has(row.id))

  if (!hasAnyProgramme) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={m.programs_empty_title()}
        description={m.programs_empty_description()}
        action={canCreate ? <CreateButton /> : undefined}
      />
    )
  }

  const choose = (view: ListView) =>
    setParams(
      prev => {
        prev.delete('hasConflicts')
        prev.delete('weeks')
        if (view === 'upcoming') prev.delete('view')
        else prev.set('view', view)
        return prev
      },
      { replace: true, preventScrollReset: true },
    )
  const toggle = (ids: number[], select: boolean) =>
    setPicked(prev => {
      const next = new Set(prev)
      for (const id of ids) {
        if (select) next.add(id)
        else next.delete(id)
      }
      return next
    })
  const weeks = periodWeeks(shown, window.period, timeZone)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-60 max-md:w-full">
          <SearchInput label={m.programs_list_search_label()} placeholder={m.programs_list_search_placeholder()} />
        </div>
        <QuickViews
          label={m.programs_filter_label()}
          views={[
            { value: 'upcoming', label: m.programs_list_view_upcoming() },
            { value: 'prepare', label: m.programs_list_view_prepare() },
            { value: 'past', label: m.programs_list_view_past() },
          ]}
          value={window.view}
          onChoose={choose}
        />
        <EventsListFilters kinds={kinds} dates={window.dates} />
        <span className="flex-1" />
        <WeeksHint />
      </div>
      <EventsListFilterChips kinds={kinds} dates={window.dates} />
      {shown.length === 0 ? (
        <NothingShown view={window.view} query={query} canCreate={canCreate && window.view === 'upcoming'} />
      ) : (
        <ProgrammeWeekTable
          // « Passés » reads back from today: the latest week first.
          weeks={window.view === 'past' ? weeks.reverse() : weeks}
          showEmptyWeeks={window.view === 'upcoming' && query === '' && types.length === 0}
          canCreate={canCreate}
          selected={picked}
          onToggle={id => toggle([id], !picked.has(id))}
          onToggleAll={toggle}
          currentWeek={weekOf(now, timeZone)}
          timeZone={timeZone}
          now={now}
        />
      )}
      {window.dates == null && <MoreWeeks window={window} />}
      {selected.length > 0 && (
        <ProgrammeBulkActions selected={selected} onClear={() => setPicked(new Set())} timeZone={timeZone} />
      )}
    </div>
  )
}

function CreateButton() {
  return (
    <Button asChild size="sm">
      <Link to="/programs/new">
        <Plus aria-hidden="true" />
        {m.programs_new_page_title()}
      </Link>
    </Button>
  )
}

/** How far the weeks shown go, and eight more: the search and the views read those weeks only. */
function MoreWeeks({ window }: { window: ListWindow }) {
  const [, setParams] = useSearchParams()
  const next = moreWeeks(window.weeks)
  const reach =
    window.view === 'past'
      ? m.programs_list_shown_since({ date: formatDay(window.period.from) })
      : m.programs_list_shown_until({ date: formatDay(window.period.to) })
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-faint text-sm">
      <span>{reach}</span>
      {next != null && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            setParams(
              prev => {
                prev.set('weeks', String(next))
                return prev
              },
              { replace: true, preventScrollReset: true },
            )
          }
        >
          {m.programs_list_more_weeks({ count: WEEKS_STEP })}
        </Button>
      )}
    </div>
  )
}

/** The weeks shown hold nothing for this view, type or search: says which, and offers to create while ahead. */
function NothingShown({ view, query, canCreate }: { view: ListView; query: string; canCreate: boolean }) {
  const title =
    query.trim() !== ''
      ? m.programs_list_no_match({ query: query.trim() })
      : view === 'prepare'
        ? m.programs_list_nothing_to_prepare()
        : view === 'past'
          ? m.programs_list_nothing_past()
          : m.programs_list_nothing_upcoming()
  return (
    <EmptyState
      icon={CalendarDays}
      title={title}
      description={view === 'upcoming' && query.trim() === '' ? m.programs_none_in_period_description() : undefined}
      action={canCreate ? <CreateButton /> : undefined}
    />
  )
}
