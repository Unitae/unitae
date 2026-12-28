import { useMap } from '@vis.gl/react-maplibre'
import { useMemo } from 'react'

import { pinState } from '~/features/territories/model/territory-draft'
import { territoryOutline } from '~/features/territories/model/territory-outline'
import MapSearchBox from '~/features/territories/ui/MapSearchBox'
import { useBboxEntrances } from '~/features/territories/ui/map/use-bbox-entrances'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { cn } from '~/shared/utils/utils'
import type { EditorMapLayerProps } from './EditorMap'
import {
  CHIP,
  EditorBaseMap,
  type EditorCanvasProps,
  EditorMapControls,
  EntranceLoadChips,
  EntrancePins,
  type Opening,
  openingOf,
  useMapEntrances,
} from './editor-base-map'
import { OutlineLayer } from './editor-map-layers'

// The editor's map itself, on MapLibre: loaded only in the browser, as its own chunk. Its frame (status, the picked
// entrance's card) is EditorMap's.

export default function EditorMapCanvas({
  tiles,
  area,
  onReady,
  onFail,
  ...layer
}: EditorMapLayerProps & EditorCanvasProps) {
  const { own, center } = layer
  const opening = useMemo(() => openingOf(own, center, area), [own, center, area])
  return (
    <EditorBaseMap tiles={tiles} area={area} opening={opening} onReady={onReady} onFail={onFail}>
      <EditorLayer {...layer} opening={opening} />
    </EditorBaseMap>
  )
}

function EditorLayer({ opening, ...props }: EditorMapLayerProps & { opening: Opening }) {
  const { bboxUrl, refreshKey, own, draft, hint, legend, visibleOf, onSelect } = props
  const { current: map } = useMap()
  const invalidateOnIds = useMemo(() => [...draft.keys()], [draft])
  const zone = useBboxEntrances({ buildUrl: bboxUrl, invalidateOnIds, refreshKey })
  const entrances = useMapEntrances(zone.viewportEntrances, own, draft)

  const outline = useMemo(() => {
    const kept = entrances.filter(entrance => {
      const state = pinState(entrance.id, entrance.standing, draft)
      return state === 'in' || state === 'add'
    })
    return territoryOutline(kept.map(entrance => ({ lat: entrance.latitude ?? 0, lng: entrance.longitude ?? 0 })))
  }, [entrances, draft])

  const goTo = (id: number) => {
    const entrance = entrances.find(candidate => candidate.id === id)
    if (entrance == null) return
    onSelect(entrance)
    if (entrance.latitude != null && entrance.longitude != null) map?.panTo([entrance.longitude, entrance.latitude])
  }

  return (
    <>
      <OutlineLayer points={outline} />
      <EntrancePins
        entrances={entrances}
        draft={draft}
        selectedId={props.selectedId}
        hotId={props.hotId}
        focus={props.focus}
        onSelect={onSelect}
        onHover={props.onHover}
      />
      <EditorMapControls opening={opening} />

      <div className="pointer-events-none absolute top-3 left-3 z-10 flex max-w-[calc(100%-5rem)] flex-col items-start gap-2">
        <MapSearchBox candidates={entrances} onSelect={goTo} />
        {hint != null && (
          <span className="rounded-md bg-foreground px-2.5 py-1.5 text-background text-xs shadow-md">{hint}</span>
        )}
        <EntranceLoadChips zone={zone} />
      </div>
      {/* The key to the dots at every width, with how many entrances the view shows, as the boards place it. */}
      <div className="pointer-events-none absolute bottom-7 left-3 z-[5] flex max-w-[calc(100%-1.5rem)] flex-wrap items-end gap-2">
        {legend}
        {visibleOf != null && !zone.loading && (
          <span className={cn(CHIP, 'text-muted-foreground tabular-nums')}>
            {m.split_tool_visible_here({
              visible: new Intl.NumberFormat(getLocale()).format(zone.viewportEntrances.length),
              total: new Intl.NumberFormat(getLocale()).format(visibleOf),
            })}
          </span>
        )}
      </div>
    </>
  )
}
