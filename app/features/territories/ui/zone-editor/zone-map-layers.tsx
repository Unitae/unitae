import { hexColors } from '@unitae/tokens'
import { Layer, Marker, Source } from '@vis.gl/react-maplibre'
import { useMemo } from 'react'

import { type ZonePoint, zoneBounds } from '~/features/territories/model/territory-zone'
import type { NeighbourZone } from '~/features/territories/model/zoning.type'
import { useDarkMode } from '~/shared/ui/hooks/use-dark-mode'
import { cn } from '~/shared/utils/utils'

// The zones under the entrances. Part of the map's chunk, browser only.

/** The other zones of the type, grey with their number; the ones overlapped in the warning's colour. */
export function NeighbourLayer({ neighbours, touched }: { neighbours: NeighbourZone[]; touched: NeighbourZone[] }) {
  const colors = hexColors[useDarkMode() ? 'dark' : 'light']
  const shapes = useMemo(() => {
    const hit = new Set(touched.map(neighbour => neighbour.id))
    return {
      type: 'FeatureCollection' as const,
      features: neighbours.map(({ id, zone }) => polygonOf(zone, { touched: hit.has(id) })),
    }
  }, [neighbours, touched])
  const color = ['case', ['get', 'touched'], colors.warning, colors['fg-faint']] as never
  return (
    <>
      <Source id="zone-neighbours" type="geojson" data={shapes}>
        <Layer
          id="zone-neighbours-fill"
          type="fill"
          paint={{ 'fill-color': color, 'fill-opacity': ['case', ['get', 'touched'], 0.22, 0.08] }}
        />
        <Layer
          id="zone-neighbours-line"
          type="line"
          paint={{ 'line-color': color, 'line-width': ['case', ['get', 'touched'], 2.5, 1.5], 'line-opacity': 0.8 }}
        />
      </Source>
      {neighbours.map(({ id, number, zone }) => {
        const { south, north, west, east } = zoneBounds(zone)
        return (
          <Marker
            key={id}
            longitude={(west + east) / 2}
            latitude={(south + north) / 2}
            style={{ zIndex: 0, pointerEvents: 'none' }}
          >
            <span
              className={cn(
                'rounded-sm bg-surface/80 px-1 font-medium text-muted-foreground text-xs tabular-nums',
                touched.some(neighbour => neighbour.id === id) && 'bg-warning-soft text-warning-text',
              )}
            >
              {number}
            </span>
          </Marker>
        )
      })}
    </>
  )
}

/** The territory's own zone while its points are not being moved: a solid line, unlike the outline of a list. */
export function ZoneLayer({ zone }: { zone: ZonePoint[] }) {
  const accent = hexColors[useDarkMode() ? 'dark' : 'light'].accent
  const shape = useMemo(() => polygonOf(zone, {}), [zone])
  return (
    <Source id="zone-own" type="geojson" data={shape}>
      <Layer id="zone-own-fill" type="fill" paint={{ 'fill-color': accent, 'fill-opacity': 0.12 }} />
      <Layer id="zone-own-line" type="line" paint={{ 'line-color': accent, 'line-width': 2.5 }} />
    </Source>
  )
}

/** The side picked, and the road it would follow: dashed over a light band, to be told from the streets and the zone. */
export function RoadLayer({ side, road }: { side: ZonePoint[] | null; road: ZonePoint[] | null }) {
  const colors = hexColors[useDarkMode() ? 'dark' : 'light']
  const picked = useMemo(() => lineOf(side), [side])
  const way = useMemo(() => lineOf(road), [road])
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const
  return (
    <>
      <Source id="zone-side" type="geojson" data={picked}>
        <Layer
          id="zone-side-line"
          type="line"
          layout={round}
          paint={{ 'line-color': colors.accent, 'line-width': 9, 'line-opacity': 0.4 }}
        />
      </Source>
      <Source id="zone-road" type="geojson" data={way}>
        <Layer
          id="zone-road-band"
          type="line"
          layout={round}
          paint={{ 'line-color': colors.surface, 'line-width': 7, 'line-opacity': 0.9 }}
        />
        <Layer
          id="zone-road-line"
          type="line"
          paint={{ 'line-color': colors.accent, 'line-width': 3.5, 'line-dasharray': [2, 1] }}
        />
      </Source>
    </>
  )
}

function lineOf(points: ZonePoint[] | null) {
  return {
    type: 'FeatureCollection' as const,
    features:
      points == null
        ? []
        : [
            {
              type: 'Feature' as const,
              properties: {},
              geometry: { type: 'LineString' as const, coordinates: points.map(({ lat, lng }) => [lng, lat]) },
            },
          ],
  }
}

function polygonOf(zone: ZonePoint[], properties: Record<string, boolean>) {
  return {
    type: 'Feature' as const,
    properties,
    geometry: { type: 'Polygon' as const, coordinates: [[...zone, zone[0]].map(point => [point.lng, point.lat])] },
  }
}
