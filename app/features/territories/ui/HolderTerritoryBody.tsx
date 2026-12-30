import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'

import type { Bbox } from '~/features/territories/model/bbox.type'
import { entrancesWithNotes } from '~/features/territories/model/entrance-notes'
import type { HolderEntrance, StreetGroup } from '~/features/territories/model/holder-territory'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { entranceRowId, HolderEntranceList } from '~/features/territories/ui/HolderEntranceList'
import { HolderTerritoryMap } from '~/features/territories/ui/HolderTerritoryMap'
import { useZoneNotes } from '~/features/territories/ui/use-zone-notes'
import { useMediaQuery } from '~/shared/ui/hooks/use-media-query'
import { cn } from '~/shared/utils/utils'

export type HolderView = 'list' | 'map'

// Matches Tailwind's `xl`: from here the list and the map sit side by side.
const SIDE_BY_SIDE = '(min-width: 1280px)'

interface HolderTerritoryBodyProps {
  streets: StreetGroup[]
  territoryType: string
  showPhone: boolean
  /**
   * The base map's tiles and area, the territory's number, and its zone when it is made by zone; null when there is no
   * map to show.
   */
  map: { tiles: string; area: Bbox; number: string; zone: ZonePoint[] | null } | null
  /** Below xl one of them at a time, as the page's « Liste / Carte » switch says. */
  view: HolderView
  onViewChange: (view: HolderView) => void
  /** False leaves the map alone on the page, at any width; without a map the list shows whatever this says. */
  listShown?: boolean
  /** The holder's loan, for a territory made by zone: the notes of its entrances are then offered over the map. */
  notesOfLoan?: number
  /** In place of the entrances when there are none: a zone with nothing surveyed in it yet. */
  whenEmpty?: string
  /** Above the entrances, in the list's column: the territory's page puts its attribution there. */
  before?: ReactNode
  /** Under the entrances, in the list's column: the history and the notes on the territory's page. */
  after?: ReactNode
  /** An action at the end of each entrance's row, shown on hover: « Voir le bâtiment » for the managers. */
  entranceAction?: (entrance: HolderEntrance) => ReactNode
}

/**
 * A held territory's entrances and its map, linked: pointing at an entrance raises its pins, picking one
 * (in the list or on the map) opens its card on the map, and the card leads back to its row.
 */
export function HolderTerritoryBody({
  streets,
  territoryType,
  showPhone,
  map,
  view,
  onViewChange,
  listShown = true,
  notesOfLoan,
  whenEmpty,
  before,
  after,
  entranceAction,
}: HolderTerritoryBodyProps) {
  const [hoveredId, setHoveredId] = useState<number | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [rowToShow, setRowToShow] = useState<number | null>(null)
  const sideBySide = useMediaQuery(SIDE_BY_SIDE)
  const entrances = useMemo(() => streets.flatMap(street => street.entrances), [streets])

  const noted = useMemo(() => entrancesWithNotes(entrances), [entrances])
  const notes = useZoneNotes({ loanId: notesOfLoan, entrances: noted, wide: sideBySide, listShown })
  // An entrance's card and the notes open in the same place: one at a time. Notes that open by themselves, because one
  // has just changed, wait for the card being read to close.
  const cardOpen = entrances.some(entrance => entrance.id === selectedId)
  const notesOpen = notes.open && !cardOpen
  const showNotes = () => {
    setSelectedId(null)
    notes.show()
  }
  const closeNotes = notes.close
  const selectOnMap = useCallback(
    (id: number) => {
      setSelectedId(id)
      if (notesOpen) closeNotes()
    },
    [notesOpen, closeNotes],
  )

  // On a phone, picking an entrance in the list shows it on the map, as « Voir dans la liste » leads back.
  const selectFromList = useCallback(
    (id: number) => {
      selectOnMap(id)
      if (sideBySide === false) onViewChange('map')
    },
    [selectOnMap, sideBySide, onViewChange],
  )
  const showInList = useCallback(
    (id: number) => {
      if (sideBySide === false) onViewChange('list')
      setRowToShow(id)
    },
    [sideBySide, onViewChange],
  )
  const close = useCallback(() => setSelectedId(null), [])

  // Once the list is on screen, its row comes into view and takes the focus.
  useEffect(() => {
    if (rowToShow == null || (sideBySide === false && view !== 'list')) return
    const row = document.getElementById(entranceRowId(rowToShow))
    row?.scrollIntoView({ block: 'center' })
    row?.querySelector('button')?.focus({ preventScroll: true })
    setRowToShow(null)
  }, [rowToShow, sideBySide, view])

  const list =
    streets.length > 0 ? (
      <HolderEntranceList
        streets={streets}
        territoryType={territoryType}
        showPhone={showPhone}
        focus={map == null ? undefined : { hoveredId, selectedId, onHover: setHoveredId, onSelect: selectFromList }}
        entranceAction={entranceAction}
      />
    ) : whenEmpty != null ? (
      <p className="rounded-lg border border-border bg-card px-4 py-5 text-muted-foreground text-sm">{whenEmpty}</p>
    ) : null
  const column =
    before != null || after != null ? (
      <div className="flex flex-col gap-6">
        {before}
        {list}
        {after}
      </div>
    ) : (
      list
    )

  if (map == null) {
    return (
      <div data-sticky-content="" className="grid items-start gap-6">
        {column}
      </div>
    )
  }

  return (
    <div
      data-sticky-content=""
      className={cn('grid items-start gap-6', listShown && 'xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]')}
    >
      {listShown && column != null && <div className={cn(view === 'map' && 'max-xl:hidden')}>{column}</div>}
      <div className={cn('xl:sticky xl:top-6', listShown && view === 'list' && 'max-xl:hidden')}>
        <HolderTerritoryMap
          tiles={map.tiles}
          area={map.area}
          number={map.number}
          zone={map.zone}
          entrances={entrances}
          territoryType={territoryType}
          showPhone={showPhone}
          hoveredId={hoveredId}
          selectedId={selectedId}
          onHover={setHoveredId}
          onSelect={selectOnMap}
          onClose={close}
          onShowInList={listShown ? showInList : undefined}
          fillScreen={sideBySide === false && view === 'map'}
          notes={{ ...notes, open: notesOpen, show: showNotes }}
        />
      </div>
    </div>
  )
}
