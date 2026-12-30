import { MAP_ATTRIBUTION } from '@unitae/tokens/map-style'
import { MapAttribution, MapControls, MapPin } from '@unitae/ui'
import { Map as MapLibreMap, Marker, useMap } from '@vis.gl/react-maplibre'
import { useEffect, useMemo, useRef, useState } from 'react'

import type { Bbox } from '~/features/territories/model/bbox.type'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { baseMapFailed } from '~/features/territories/ui/map/map-state'
import { useBaseStyle } from '~/features/territories/ui/map/maplibre-base'
import { ZoneLayer } from '~/features/territories/ui/zone-editor/zone-map-layers'
import * as m from '~/i18n/paraglide/messages'

// The territory's map itself, on MapLibre: loaded only in the browser, as its own chunk. Our pins, our controls, our
// quiet base, tiles and glyphs served by the instance (map/maplibre-base). The frame around it (caption, loading and
// failure, the entrance card) is HolderTerritoryMap's.

export interface HolderMapPin {
  key: string
  entranceId: number
  number: string
  label: string
  lat: number
  lng: number
}

type LngLatBounds = [[number, number], [number, number]]

const PADDING = 48
// The notes' card (xl:w-85) and its margins, on the right.
const PADDING_WITH_NOTES = { top: PADDING, bottom: PADDING, left: PADDING, right: 376 }
const MAX_FIT_ZOOM = 17

function boundsOf(points: ZonePoint[]): LngLatBounds {
  const lngs = points.map(point => point.lng)
  const lats = points.map(point => point.lat)
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ]
}

interface HolderMapCanvasProps {
  tiles: string
  area: Bbox
  pins: HolderMapPin[]
  /** The territory's zone, or null when it is a list of entrances. There is always a zone or a pin. */
  zone: ZonePoint[] | null
  hoveredId: number | null
  selectedId: number | null
  selectedPoint: { lat: number; lng: number } | null
  /** Keeps the zone clear of the notes, which open in the map's corner on a wide screen. */
  roomForNotes: boolean
  onHover: (id: number | null) => void
  onSelect: (id: number) => void
  onReady: () => void
  onFail: () => void
}

export default function HolderMapCanvas({
  tiles,
  area,
  pins,
  zone,
  hoveredId,
  selectedId,
  selectedPoint,
  roomForNotes,
  onHover,
  onSelect,
  onReady,
  onFail,
}: HolderMapCanvasProps) {
  const style = useBaseStyle(tiles)
  const bounds = useMemo(() => boundsOf([...(zone ?? []), ...pins]), [zone, pins])
  const padding = roomForNotes ? PADDING_WITH_NOTES : PADDING
  const ready = useRef(false)
  // The pins arrive with the base map, as the board says, not over an empty frame.
  const [drawn, setDrawn] = useState(false)

  return (
    <>
      <MapLibreMap
        mapStyle={style}
        initialViewState={{ bounds, fitBoundsOptions: { padding, maxZoom: MAX_FIT_ZOOM } }}
        maxBounds={[area.swLng, area.swLat, area.neLng, area.neLat]}
        dragRotate={false}
        pitchWithRotate={false}
        touchPitch={false}
        attributionControl={false}
        style={{ position: 'absolute', inset: 0 }}
        onLoad={event => event.target.touchZoomRotate.disableRotation()}
        onIdle={() => {
          if (ready.current) return
          ready.current = true
          setDrawn(true)
          onReady()
        }}
        onError={event => {
          if (baseMapFailed(event.error)) onFail()
        }}
      >
        {drawn && zone != null && <ZoneLayer zone={zone} />}
        {(drawn ? pins : []).map(pin => {
          const isSelected = pin.entranceId === selectedId
          const isHovered = pin.entranceId === hoveredId
          return (
            <Marker
              key={pin.key}
              longitude={pin.lng}
              latitude={pin.lat}
              anchor="bottom"
              style={{ zIndex: isSelected ? 3 : isHovered ? 2 : 1 }}
            >
              <MapPin
                label={pin.label}
                state={isSelected ? 'selected' : isHovered ? 'hovered' : 'idle'}
                onSelect={() => onSelect(pin.entranceId)}
                onHover={hovering => onHover(hovering ? pin.entranceId : null)}
              >
                {pin.number}
              </MapPin>
            </Marker>
          )
        })}
        <Controls bounds={bounds} padding={padding} />
        <FollowSelection point={selectedPoint} clearOfCard={zone != null} />
      </MapLibreMap>
      <MapAttribution sources={MAP_ATTRIBUTION} />
    </>
  )
}

/** Our zoom and « Recentrer », in place of the map's own controls. */
function Controls({ bounds, padding }: { bounds: LngLatBounds; padding: typeof PADDING | typeof PADDING_WITH_NOTES }) {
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
      onRecenter={() => map?.fitBounds(bounds, { padding, maxZoom: MAX_FIT_ZOOM })}
    />
  )
}

// The corner an entrance's card takes, at the bottom right of the map: about this much, its margins included.
const CARD_CORNER = { width: 340, height: 220 }

/**
 * Brings the entrance picked in the list, or in the notes of a zone, into view when the map has been moved away from
 * it. On the map of a zone, also when its own card would cover it.
 */
function FollowSelection({ point, clearOfCard }: { point: { lat: number; lng: number } | null; clearOfCard: boolean }) {
  const { current: map } = useMap()
  const lat = point?.lat
  const lng = point?.lng
  useEffect(() => {
    if (map == null || lat == null || lng == null) return
    if (clearOfCard) {
      const { clientWidth, clientHeight } = map.getContainer()
      const { x, y } = map.project([lng, lat])
      const covered = x > clientWidth - CARD_CORNER.width && y > clientHeight - CARD_CORNER.height
      if (covered) return void map.panTo([lng, lat], { offset: [0, -clientHeight / 6] })
    }
    if (!map.getBounds().contains([lng, lat])) map.panTo([lng, lat])
  }, [map, lat, lng, clearOfCard])
  return null
}
