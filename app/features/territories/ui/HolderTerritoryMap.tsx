import { MapCaption, MapStatus } from '@unitae/ui'
import { type CSSProperties, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { Bbox } from '~/features/territories/model/bbox.type'
import type { HolderEntrance } from '~/features/territories/model/holder-territory'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { HolderEntranceCard } from '~/features/territories/ui/HolderEntranceCard'
import { loadHolderMapCanvas, MAPLIBRE_WORKER_URL } from '~/features/territories/ui/holder-map-chunk'
import { type MapState, mapStateAfter } from '~/features/territories/ui/map/map-state'
import { ZoneNotes } from '~/features/territories/ui/ZoneNotes'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { cn } from '~/shared/utils/utils'

// MapLibre is heavy and needs the browser: it comes as its own chunk, asked for as soon as this module runs in the
// browser — alongside the page's own code, not after hydration — and rendered once the page has hydrated.
if (typeof window !== 'undefined') loadHolderMapCanvas().catch(() => undefined)
const HolderMapCanvas = lazy(loadHolderMapCanvas)

// Beside the list on a wide screen. Alone on a phone, it takes the height left under the page's header, less
// the bottom padding the layout keeps for the tab bar (AppLayout: 4.5rem below md, 1.5rem above), so the page
// never scrolls and one finger moves the map.
const SIDE = 'h-[60vh] max-h-[720px] xl:h-[calc(100vh-10rem)]'
const FILL =
  'h-[calc(100dvh-var(--map-top,16rem)-4.5rem-env(safe-area-inset-bottom))] min-h-72 md:h-[calc(100dvh-var(--map-top,16rem)-1.5rem)]'

interface HolderTerritoryMapProps {
  /** Tile address template of the instance's base map. */
  tiles: string
  /** The congregation's area: the map stays within it. */
  area: Bbox
  number: string
  /** Its zone, when it is made by zone: drawn under the pins, and shown even without any. */
  zone: ZonePoint[] | null
  entrances: HolderEntrance[]
  territoryType: string
  showPhone: boolean
  hoveredId: number | null
  selectedId: number | null
  onHover: (id: number | null) => void
  onSelect: (id: number) => void
  onClose: () => void
  /** Leads to an entrance's row; left out where the page has no list. */
  onShowInList?: (id: number) => void
  /** The map alone on a phone's screen: as tall as what is left, moved with one finger. */
  fillScreen: boolean
  /** The entrances with a note, whether their notes are open and have room beside the zone. None on a page without its button. */
  notes: { entrances: HolderEntrance[]; open: boolean; show: () => void; close: () => void; room: boolean }
}

/** The territory's buildings on a map, each pin carrying its number, linked to the list when the page has one. */
export function HolderTerritoryMap({
  tiles,
  area,
  number,
  zone,
  entrances,
  territoryType,
  showPhone,
  hoveredId,
  selectedId,
  onHover,
  onSelect,
  onClose,
  onShowInList,
  fillScreen,
  notes,
}: HolderTerritoryMapProps) {
  const { ref, top } = useMapTop(fillScreen)
  const card = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<MapState>('loading')
  const [attempt, setAttempt] = useState(0)
  const [inBrowser, setInBrowser] = useState(false)
  useEffect(() => setInBrowser(true), [])

  const pins = useMemo(
    () =>
      entrances.flatMap(entrance =>
        entrance.points.map((point, index) => ({
          ...point,
          key: `${entrance.id}-${index}`,
          entranceId: entrance.id,
          label: `${point.number} ${entrance.street}`,
        })),
      ),
    [entrances],
  )

  if (pins.length === 0 && zone == null) return null
  const hasNotes = notes.entrances.length > 0
  const selected = entrances.find(entrance => entrance.id === selectedId) ?? null

  return (
    <section
      ref={ref}
      aria-label={m.my_territories_map_label({ number })}
      style={top == null ? undefined : ({ '--map-top': `${top}px` } as CSSProperties)}
      className={cn('border-border bg-subtle relative overflow-hidden rounded-lg border', fillScreen ? FILL : SIDE)}
    >
      {/* The worker MapLibre starts once its chunk runs: fetched now, it comes from the cache then. */}
      <link rel="prefetch" href={MAPLIBRE_WORKER_URL} />
      {inBrowser && (
        <Suspense fallback={null}>
          <HolderMapCanvas
            key={attempt}
            tiles={tiles}
            area={area}
            pins={pins}
            zone={zone}
            hoveredId={hoveredId}
            selectedId={selectedId}
            // The map alone on a wide page leaves room for its notes, open or not: it never moves under the reader.
            roomForNotes={hasNotes && notes.room}
            selectedPoint={selected?.points[0] ?? null}
            card={zone == null ? null : card}
            onHover={onHover}
            onSelect={onSelect}
            onReady={() => setState(current => mapStateAfter(current, 'ready'))}
            onFail={() => setState(current => mapStateAfter(current, 'failed'))}
          />
        </Suspense>
      )}

      {pins.length > 0 && onShowInList != null && !hasNotes && (
        <MapCaption>{m.my_territories_map_caption()}</MapCaption>
      )}
      {state === 'loading' && <MapStatus tone="loading">{m.my_territories_map_loading()}</MapStatus>}
      {state === 'failed' && (
        <MapStatus
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setState(current => mapStateAfter(current, 'retry'))
                setAttempt(previous => previous + 1)
              }}
            >
              {m.my_territories_map_retry()}
            </Button>
          }
        >
          {m.my_territories_map_unavailable()}
        </MapStatus>
      )}
      {hasNotes && (
        <ZoneNotes
          entrances={notes.entrances}
          open={notes.open}
          onOpen={notes.show}
          onClose={notes.close}
          onSelect={onSelect}
        />
      )}
      <div ref={card} aria-live="polite">
        {selected != null && (
          <HolderEntranceCard
            key={selected.id}
            entrance={selected}
            territoryType={territoryType}
            showPhone={showPhone}
            onClose={onClose}
            onShowInList={onShowInList == null ? undefined : () => onShowInList(selected.id)}
          />
        )}
      </div>
    </section>
  )
}

/** Where the map starts on the page, measured from the top while it fills a phone's screen. */
function useMapTop(active: boolean) {
  const ref = useRef<HTMLElement>(null)
  const [top, setTop] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!active) return
    const measure = () => {
      if (ref.current != null) setTop(ref.current.getBoundingClientRect().top + window.scrollY)
    }
    window.scrollTo(0, 0)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [active])
  return { ref, top }
}
