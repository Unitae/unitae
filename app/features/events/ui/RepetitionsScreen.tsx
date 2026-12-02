import { Plus, Repeat } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { filterRepetitionGroups } from '~/features/events/model/repetitions'
import type { RepetitionGroup } from '~/features/events/model/repetitions.type'
import { RepetitionList } from '~/features/events/ui/RepetitionList'
import { RepetitionPanel } from '~/features/events/ui/RepetitionPanel'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { EmptyState } from '~/shared/ui/EmptyState'
import { FilterChipBar } from '~/shared/ui/filters/FilterChipBar'
import { FiltersPopover } from '~/shared/ui/filters/FiltersPopover'
import { activeFilterChips, chosenOptions, type FilterField } from '~/shared/ui/filters/filter-fields'
import { listWalk } from '~/shared/ui/hooks/side-editor-walk'
import { useMediaQuery } from '~/shared/ui/hooks/use-media-query'
import { ListWithPanel, sidePanelWalk } from '~/shared/ui/ListWithPanel'
import { PageTopbar } from '~/shared/ui/PageTopbar'
import { SearchInput } from '~/shared/ui/SearchInput'
import { Switch } from '~/shared/ui/switch'

export interface RepetitionsPage {
  groups: RepetitionGroup[]
  today: string
  /** Ended repetitions are listed (`?ended=1`). */
  showsEnded: boolean
  /** Some repetition of the reader's kinds has ended: the « terminées » switch stays while none is in force. */
  hasEnded: boolean
  /** The kinds whose repetitions the reader may create and change: every one, or theirs (D54, D56). */
  editableKinds: 'all' | number[]
}

const DOCKED = '(min-width: 1280px)'

/**
 * « Évènements récurrents » under Réunions (board TourB-Repetitions, spec D56's « Répétitions »): every repetition by
 * kind, searched by its name or its kind's, filtered by kind, ended ones on request. A row opens the repetition beside the list from 1280 px, in a sheet below;
 * what is open lives in the address (`?repetition=`), so a reload or a shared link comes back to it.
 */
export function RepetitionsScreen({ page, help }: { page: RepetitionsPage; help: ReactNode }) {
  const [params, setParams] = useSearchParams()
  const docked = useMediaQuery(DOCKED) === true
  const kindField: FilterField = {
    param: 'kind',
    label: m.repetitions_filter_kind(),
    allLabel: m.repetitions_filter_kind_all(),
    options: page.groups.map(group => ({ value: String(group.kind.id), label: group.kind.name })),
    multiple: true,
  }
  const fields = [kindField]
  const chips = activeFilterChips(fields, params)
  const groups = filterRepetitionGroups(page.groups, {
    query: params.get('q') ?? '',
    // Only the kinds the filter knows, as its chips show them: a kind no longer listed filters nothing.
    kinds: chosenOptions(kindField, params).map(option => Number(option.value)),
  })

  const ids = groups.flatMap(group => group.rows.map(row => row.id))
  const openId = Number(params.get('repetition'))
  const open = page.groups
    .flatMap(group => group.rows.map(row => ({ row, kind: group.kind })))
    .find(each => each.row.id === openId)
  const hrefOf = (id: number) => {
    const next = new URLSearchParams(params)
    next.set('repetition', String(id))
    next.delete('help')
    return `?${next.toString()}`
  }
  const select = (id: number | null) =>
    setParams(previous => {
      if (id == null) previous.delete('repetition')
      else previous.set('repetition', String(id))
      return previous
    })
  const walk = open == null ? null : listWalk(ids, open.row.id, select)
  const panel =
    open == null ? null : (
      <RepetitionPanel
        row={open.row}
        kind={open.kind}
        today={page.today}
        canEdit={page.editableKinds === 'all' || page.editableKinds.includes(open.kind.id)}
        docked={docked}
        walk={sidePanelWalk(walk, { previous: m.repetitions_walk_previous(), next: m.repetitions_walk_next() })}
        onClose={() => select(null)}
      />
    )

  const nothingAtAll = page.groups.length === 0 && !page.hasEnded
  return (
    // The marker lets the app shell stop clipping as a scroll container, so the docked panel can stick.
    <div data-sticky-content="" className="flex flex-col gap-5">
      <PageTopbar
        trail={[{ label: m.sidebar_meetings() }, { label: m.repetitions_title() }]}
        actions={
          <Button asChild size="sm">
            <Link to="/programs/repetitions/new">
              <Plus aria-hidden="true" />
              {m.repetitions_new()}
            </Link>
          </Button>
        }
        className="mb-0"
        help={help}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-h1">{m.repetitions_title()}</h1>
            <p className="text-muted-foreground m-0">{m.repetitions_subtitle()}</p>
          </div>
          <div className="-mr-2 shrink-0 empty:hidden md:hidden">{help}</div>
        </div>
      </PageTopbar>

      {nothingAtAll ? (
        <EmptyState
          icon={Repeat}
          title={m.repetitions_empty_title()}
          description={m.repetitions_empty_description()}
          action={
            <Button asChild size="sm">
              <Link to="/programs/repetitions/new">{m.repetitions_new()}</Link>
            </Button>
          }
        />
      ) : (
        <ListWithPanel panel={docked ? panel : null} onPanelKeyDown={walk?.onKeyDown}>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-56 flex-1 sm:max-w-60">
              <SearchInput placeholder={m.repetitions_search_short()} label={m.repetitions_search_placeholder()} />
            </div>
            <FiltersPopover fields={fields} />
            <span className="flex-1" />
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <Switch
                id="repetitions-ended"
                checked={page.showsEnded}
                onCheckedChange={on =>
                  setParams(previous => {
                    if (on) previous.set('ended', '1')
                    else previous.delete('ended')
                    return previous
                  })
                }
              />
              <label htmlFor="repetitions-ended">{m.repetitions_show_ended()}</label>
            </div>
          </div>
          {chips.length > 0 && <FilterChipBar chips={chips} clearParams={fields.map(field => field.param)} />}
          {groups.length === 0 ? (
            <p className="border-border text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
              {page.groups.length === 0 && !page.showsEnded ? m.repetitions_none_current() : m.repetitions_no_match()}
            </p>
          ) : (
            <RepetitionList
              groups={groups}
              today={page.today}
              selectedId={open?.row.id ?? null}
              hrefOf={hrefOf}
              compact={docked && open != null}
            />
          )}
          <p className="text-faint m-0 max-w-3xl text-sm">{m.repetitions_footnote()}</p>
        </ListWithPanel>
      )}
      {!docked && panel}
    </div>
  )
}
