import { Marker, useMap } from '@vis.gl/react-maplibre'
import { useMemo, useState } from 'react'

import { territoryOutline } from '~/features/territories/model/territory-outline'
import MapSearchBox from '~/features/territories/ui/MapSearchBox'
import { useBboxEntrances } from '~/features/territories/ui/map/use-bbox-entrances'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import {
  boundsOf,
  EditorBaseMap,
  type EditorCanvasProps,
  EditorMapControls,
  EntranceLoadChips,
  EntrancePins,
  type Opening,
  openingOf,
  useMapEntrances,
} from '../editor/editor-base-map'
import { OutlineLayer } from '../editor/editor-map-layers'
import { useZoneDrawing } from './use-zone-drawing'
import type { ZoneMapLayerProps } from './ZoneMap'
import { NeighbourLayer, RoadLayer, ZoneLayer } from './zone-map-layers'

// The zone editor's map itself, on MapLibre with terra-draw: loaded only in the browser, as its own chunk.

export default function ZoneMapCanvas({
  tiles,
  area,
  onReady,
  onFail,
  ...layer
}: ZoneMapLayerProps & EditorCanvasProps) {
  const [loaded, setLoaded] = useState(false)
  // Where it opens and the recenter button returns: the zone as the page opened, which a point moved must not carry along.
  const [opening] = useState<Opening>(() =>
    layer.zone != null ? { bounds: boundsOf(layer.zone) } : openingOf(layer.own, layer.center, area),
  )
  return (
    <EditorBaseMap
      drawable
      tiles={tiles}
      area={area}
      opening={opening}
      onLoaded={() => setLoaded(true)}
      onReady={onReady}
      onFail={onFail}
    >
      <ZoneEditorLayer {...layer} opening={opening} loaded={loaded} />
    </EditorBaseMap>
  )
}

function ZoneEditorLayer({ opening, loaded, ...props }: ZoneMapLayerProps & { opening: Opening; loaded: boolean }) {
  const { zone, stage, own, draft, corner, onSelect } = props
  const { current: map } = useMap()
  const loading = useBboxEntrances({ buildUrl: props.bboxUrl, refreshKey: props.refreshKey })
  const entrances = useMapEntrances(loading.viewportEntrances, own, draft)
  useZoneDrawing({ ...props, loaded })
  const working = stage !== 'rest'

  // A territory whose zone is not drawn yet still goes by its list: the dashed outline of it.
  const outline = useMemo(
    () => territoryOutline(own.map(entrance => ({ lat: entrance.latitude ?? 0, lng: entrance.longitude ?? 0 }))),
    [own],
  )
  const picked = stage === 'shaping' && corner != null ? zone?.[corner] : null

  const goTo = (id: number) => {
    const entrance = entrances.find(candidate => candidate.id === id)
    if (entrance == null) return
    if (!working) onSelect(entrance)
    if (entrance.latitude != null && entrance.longitude != null) map?.panTo([entrance.longitude, entrance.latitude])
  }

  return (
    <>
      <NeighbourLayer neighbours={props.neighbours} touched={props.touched} />
      {zone == null && <OutlineLayer points={outline} />}
      {zone != null && !working && <ZoneLayer zone={zone} />}
      {working && <RoadLayer side={props.side} road={props.road} />}
      <EntrancePins
        entrances={entrances}
        draft={draft}
        selectedId={props.selectedId}
        hotId={props.hotId}
        focus={props.focus}
        behind={working}
        onSelect={onSelect}
        onHover={props.onHover}
      />
      {picked != null && (
        <Marker longitude={picked.lng} latitude={picked.lat} style={{ zIndex: 5, pointerEvents: 'none' }}>
          <span className="block size-6 rounded-full border-2 border-brand bg-brand/20" />
        </Marker>
      )}
      <EditorMapControls opening={opening} />

      <div className="pointer-events-none absolute top-3 left-3 z-10 flex max-w-[calc(100%-5rem)] flex-col items-start gap-2">
        <MapSearchBox candidates={entrances} onSelect={goTo} />
        {working && (
          <div className="hidden items-center gap-2 md:flex">
            <span role="status" className="rounded-md bg-foreground px-2.5 py-1.5 text-background text-xs shadow-md">
              {stage === 'drawing' ? m.territory_zone_hint_draw() : m.territory_zone_hint_shape()}
            </span>
            {stage === 'drawing' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="pointer-events-auto"
                onClick={() => props.controls.current?.undoPoint()}
              >
                {m.territory_zone_undo_point()}
              </Button>
            )}
          </div>
        )}
        <EntranceLoadChips zone={loading} />
      </div>
      <div className="pointer-events-none absolute inset-x-3 bottom-7 z-[5] flex flex-col items-start gap-2">
        <div className={working ? 'max-md:hidden' : undefined}>{props.legend}</div>
        <div className="pointer-events-auto w-full md:hidden">{props.bar}</div>
      </div>
    </>
  )
}
