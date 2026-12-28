import { MAP_ATTRIBUTION } from '@unitae/tokens/map-style'
import { MapAttribution, MapCluster, MapControls } from '@unitae/ui'
import { Map as MapLibreMap, type MapRef, Marker, useMap } from '@vis.gl/react-maplibre'
import { Info, Loader2, RefreshCw } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import type { Bbox } from '~/features/territories/model/bbox.type'
import { type Draft, pinState } from '~/features/territories/model/territory-draft'
import { baseMapFailed } from '~/features/territories/ui/map/map-state'
import { useBaseStyle } from '~/features/territories/ui/map/maplibre-base'
import type { UseBboxEntrancesResult } from '~/features/territories/ui/map/use-bbox-entrances'
import * as m from '~/i18n/paraglide/messages'
import { cn } from '~/shared/utils/utils'
import type { EditorMapFocus } from './EditorMap'
import { clusterIndex } from './editor-clusters'
import { entrancesCount } from './editor-labels'
import type { MapEntrance } from './editor-map-entrance'
import { EntranceMarker } from './editor-map-layers'

// What the two editors' maps share, by entrance and by zone: the base, its controls, the entrances as pins and what
// their loading says. Part of the maps' chunks, browser only.

/** Keeps the outermost entrances off the map's edges. */
const MARGIN = 0.0008
/** The smallest area the map opens on, in degrees: a few streets. */
const MIN_SPAN = 0.004
/** Where the map opens on the congregation when the territory has no placed entrance: a few streets around. */
const START_ZOOM = 14
/** From this zoom on every entrance shows alone (editor-clusters). */
const STREET_ZOOM = 15
/** A row picked in the list: the map comes this close, unless it already shows the street. */
const FOCUS_ZOOM = 16
export const CHIP =
  'pointer-events-auto inline-flex items-center gap-1.5 rounded-md bg-surface px-2 py-1 text-xs shadow-md ring-1 ring-border'

type LngLatBounds = [[number, number], [number, number]]
export type Opening = { bounds: LngLatBounds } | { longitude: number; latitude: number; zoom: number }

export interface EditorCanvasProps {
  tiles: string
  area: Bbox
  onReady: () => void
  onFail: () => void
}

interface EditorBaseMapProps extends EditorCanvasProps {
  opening: Opening
  /** Shapes are drawn on it by terra-draw, whose layers are not in our style (see `styleDiffing` below). */
  drawable?: boolean
  onLoaded?: () => void
  children: ReactNode
}

export function EditorBaseMap(props: EditorBaseMapProps) {
  const { tiles, area, opening, drawable = false, onLoaded, onReady, onFail, children } = props
  const style = useBaseStyle(tiles)
  const ready = useRef(false)
  return (
    <>
      <MapLibreMap
        mapStyle={style}
        // A new style (light or dark) must replace the old one whole, so that `style.load` fires and terra-draw starts
        // again on it, rather than being diffed away.
        styleDiffing={!drawable}
        // Two quick points are two points, not a zoom.
        doubleClickZoom={!drawable}
        initialViewState={opening}
        maxBounds={[area.swLng, area.swLat, area.neLng, area.neLat]}
        dragRotate={false}
        pitchWithRotate={false}
        touchPitch={false}
        attributionControl={false}
        style={{ position: 'absolute', inset: 0 }}
        onLoad={event => {
          event.target.touchZoomRotate.disableRotation()
          onLoaded?.()
        }}
        onIdle={() => {
          if (ready.current) return
          ready.current = true
          onReady()
        }}
        onError={event => {
          if (baseMapFailed(event.error)) onFail()
        }}
      >
        {children}
      </MapLibreMap>
      <MapAttribution sources={MAP_ATTRIBUTION} />
    </>
  )
}

/** What the zone shows, then the territory's own entrances, then the changed ones even out of the zone. */
export function useMapEntrances(
  viewport: UseBboxEntrancesResult['viewportEntrances'],
  own: MapEntrance[],
  draft: Draft,
): MapEntrance[] {
  return useMemo(() => {
    const byId = new Map<number, MapEntrance>()
    for (const entrance of viewport) {
      byId.set(entrance.id, { ...entrance, standing: entrance.status, otherTerritory: entrance.otherTerritory })
    }
    for (const entrance of own) byId.set(entrance.id, entrance)
    for (const change of draft.values()) {
      if (byId.has(change.entrance.id) || change.entrance.latitude == null) continue
      byId.set(change.entrance.id, { ...change.entrance, standing: 'available', otherTerritory: null })
    }
    return [...byId.values()]
  }, [viewport, own, draft])
}

interface EntrancePinsProps {
  entrances: MapEntrance[]
  draft: Draft
  selectedId: number | null
  hotId: number | null
  /** A row picked in the list: the map goes to its entrance. */
  focus: EditorMapFocus | null
  /** Behind a shape being drawn: they fade and let the pointer through. */
  behind?: boolean
  onSelect: (entrance: MapEntrance) => void
  onHover: (id: number | null) => void
}

export function EntrancePins(props: EntrancePinsProps) {
  const { entrances, draft, selectedId, hotId, focus, behind = false, onSelect, onHover } = props
  const { current: map } = useMap()
  const index = useMemo(() => clusterIndex(entrances), [entrances])
  const view = useMapView()
  const items = useMemo(() => (view == null ? [] : index.itemsIn(view.bounds, view.zoom)), [index, view])

  // A row picked in the list moves the map; the entrances changing under it afterwards must not.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the focus request alone triggers it
  useEffect(() => {
    if (focus == null || map == null) return
    const entrance = entrances.find(candidate => candidate.id === focus.id)
    if (entrance?.latitude == null || entrance.longitude == null) return
    const zoom = map.getZoom()
    map.easeTo({ center: [entrance.longitude, entrance.latitude], zoom: zoom < STREET_ZOOM ? FOCUS_ZOOM : zoom })
  }, [focus, map])

  return items.map(item =>
    item.kind === 'cluster' ? (
      <Marker
        key={`cluster-${item.id}`}
        longitude={item.lng}
        latitude={item.lat}
        style={{ zIndex: 4, pointerEvents: behind ? 'none' : 'auto' }}
      >
        <div className={cn(behind && 'opacity-40')}>
          <MapCluster
            count={item.count}
            label={entrancesCount(item.count)}
            onSelect={() => map?.easeTo({ center: [item.lng, item.lat], zoom: index.expansionZoom(item.id) })}
          />
        </div>
      </Marker>
    ) : (
      <EntranceMarker
        key={item.entrance.id}
        entrance={item.entrance}
        state={pinState(item.entrance.id, item.entrance.standing, draft)}
        selected={item.entrance.id === selectedId}
        hot={item.entrance.id === hotId}
        behind={behind}
        onSelect={onSelect}
        onHover={onHover}
      />
    ),
  )
}

export function EditorMapControls({ opening }: { opening: Opening }) {
  const { current: map } = useMap()
  return (
    <MapControls
      labels={{
        zoomIn: m.my_territories_map_zoom_in(),
        zoomOut: m.my_territories_map_zoom_out(),
        recenter: m.my_territories_map_recenter(),
      }}
      onZoomIn={() => map?.zoomIn()}
      onZoomOut={() => map?.zoomOut()}
      onRecenter={() => {
        if ('bounds' in opening) map?.fitBounds(opening.bounds)
        else map?.easeTo({ center: [opening.longitude, opening.latitude], zoom: opening.zoom })
      }}
    />
  )
}

/** While the entrances load, when there are too many to show, and when they could not be loaded. */
export function EntranceLoadChips({ zone }: { zone: UseBboxEntrancesResult }) {
  return (
    <>
      {zone.loading && (
        <span role="status" className={cn(CHIP, 'text-muted-foreground')}>
          <Loader2 className="size-3 animate-spin" aria-hidden="true" />
          {m.territories_map_loading()}
        </span>
      )}
      {zone.truncated && (
        <span className={cn(CHIP, 'text-muted-foreground')}>
          <Info className="size-3" aria-hidden="true" />
          {zone.truncatedTotal != null
            ? m.territories_map_truncated_hint_with_count({ total: String(zone.truncatedTotal) })
            : m.territories_map_truncated_hint()}
        </span>
      )}
      {zone.error && (
        <button type="button" onClick={zone.retryLastLoad} className={cn(CHIP, 'text-destructive hover:bg-hover')}>
          <RefreshCw className="size-3" aria-hidden="true" />
          {m.territories_map_load_error()}
        </button>
      )}
    </>
  )
}

/** The view to group entrances for: what shows, plus half again around it so a short drag finds them drawn. */
export function useMapView() {
  const { current: map } = useMap()
  const [view, setView] = useState<{ bounds: [number, number, number, number]; zoom: number } | null>(null)
  useEffect(() => {
    if (map == null) return
    const update = () => setView(viewOf(map))
    update()
    map.on('moveend', update)
    return () => {
      map.off('moveend', update)
    }
  }, [map])
  return view
}

function viewOf(map: MapRef): { bounds: [number, number, number, number]; zoom: number } {
  const bounds = map.getBounds()
  const padLng = (bounds.getEast() - bounds.getWest()) / 2
  const padLat = (bounds.getNorth() - bounds.getSouth()) / 2
  return {
    bounds: [
      Math.max(-180, bounds.getWest() - padLng),
      Math.max(-85, bounds.getSouth() - padLat),
      Math.min(180, bounds.getEast() + padLng),
      Math.min(85, bounds.getNorth() + padLat),
    ],
    zoom: map.getZoom(),
  }
}

/** Where the map opens: around the territory's entrances, else on the congregation's, else on its whole area. */
export function openingOf(own: MapEntrance[], center: { lat: number; lng: number } | null, area: Bbox): Opening {
  const placed = own.flatMap(entrance =>
    entrance.latitude == null || entrance.longitude == null
      ? []
      : [{ lat: entrance.latitude, lng: entrance.longitude }],
  )
  if (placed.length > 0) return { bounds: boundsOf(placed) }
  if (center != null) return { longitude: center.lng, latitude: center.lat, zoom: START_ZOOM }
  return {
    bounds: [
      [area.swLng, area.swLat],
      [area.neLng, area.neLat],
    ],
  }
}

/** Around the points, with at least a few streets: one entrance alone would open at the closest zoom. */
export function boundsOf(points: readonly { lat: number; lng: number }[]): LngLatBounds {
  const lats = points.map(point => point.lat)
  const lngs = points.map(point => point.lng)
  const pad = (low: number, high: number) => Math.max(MARGIN, (MIN_SPAN - (high - low)) / 2)
  const [south, north] = [Math.min(...lats), Math.max(...lats)]
  const [west, east] = [Math.min(...lngs), Math.max(...lngs)]
  return [
    [west - pad(west, east), south - pad(south, north)],
    [east + pad(west, east), north + pad(south, north)],
  ]
}
