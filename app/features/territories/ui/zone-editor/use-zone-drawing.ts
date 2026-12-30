import { hexColors } from '@unitae/tokens'
import { useMap } from '@vis.gl/react-maplibre'
import type { Map as MapLibreGlMap } from 'maplibre-gl'
import { useCallback, useEffect, useRef } from 'react'
import type { TerraDraw } from 'terra-draw'

import { METRES_PER_DEGREE, type ZonePoint } from '~/features/territories/model/territory-zone'
import { snapToNeighbours } from '~/features/territories/model/zone-drawing'
import { sideAt } from '~/features/territories/model/zone-road'
import { useDarkMode } from '~/shared/ui/hooks/use-dark-mode'
import {
  closeShape,
  onShapeChange,
  pointerReach,
  pointsLaid,
  seedPolygon,
  selectShape,
  startDraw,
} from '../card-overlay-draw'
import { createRoadLaying } from './road-laying'
import { isTyping } from './use-zone-editor'
import type { ZoneMapLayerProps } from './ZoneMap'

/** How near a neighbour a point sticks to it, on screen. */
const SNAP_PIXELS = 10
/** How near a point a tap picks it: a finger's width. */
const PICK_PIXELS = 22
const CLOSING_CLICK_MS = 400

type RoadLaying = ReturnType<typeof createRoadLaying>

type DrawingProps = Pick<
  ZoneMapLayerProps,
  'zone' | 'neighbours' | 'stage' | 'revision' | 'controls' | 'onCorner' | 'onSide' | 'onLaid' | 'onReshaped'
> & { loaded: boolean }

/** terra-draw on the zone editor's map, while a zone is drawn or its points are moved. */
export function useZoneDrawing(props: DrawingProps) {
  const { stage, revision, loaded, controls, onCorner, onSide } = props
  const { current: mapRef } = useMap()
  const dark = useDarkMode()
  const started = useRef<(ReturnType<typeof startDraw> & { roads: RoadLaying }) | null>(null)
  // Read without starting terra-draw again, which would drop the points laid: the zone moves with every point.
  const latest = useRef(props)
  latest.current = props
  const look = useRef({ color: '', surface: '' })
  const colors = hexColors[dark ? 'dark' : 'light']
  look.current = { color: colors.accent, surface: colors.surface }

  const report = useCallback((current: { draw: TerraDraw; roads: RoadLaying }) => {
    latest.current.onLaid(pointsLaid(current.draw), current.roads.endsOnRoad())
  }, [])

  // Closing a zone goes from drawing it to moving its points on the same terra-draw: only `active` starts it.
  const active = stage !== 'rest'
  const closed = useRef(false)
  const closedAt = useRef(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a revision asks for a fresh start, on another zone or none
  useEffect(() => {
    const map = mapRef?.getMap()
    if (map == null || !loaded || !active) return
    let unsubscribe: (() => void) | null = null
    closed.current = latest.current.stage === 'shaping'

    const stop = () => {
      unsubscribe?.()
      unsubscribe = null
      try {
        started.current?.draw.stop()
      } catch {
        // A new style already took terra-draw's layers away.
      }
      started.current = null
      // Stopped in the middle of a drag (Escape), terra-draw would leave the map stuck.
      map.dragPan.enable()
    }
    const start = () => {
      stop()
      let current: ReturnType<typeof startDraw>
      let roads: RoadLaying | null = null
      try {
        current = startDraw(map, look.current, {
          pageDriven: true,
          snap: point =>
            roads?.isLaying()
              ? undefined
              : (snapToNeighbours(point, latest.current.neighbours, SNAP_PIXELS * metresPerPixel(map)) ?? undefined),
        })
      } catch {
        // A new style is still loading (the page switched theme): `style.load` starts it again.
        return
      }
      const laying = createRoadLaying(current.draw, current.polygon)
      roads = laying
      const running = { ...current, roads: laying }
      started.current = running
      const { zone } = latest.current
      if (closed.current && zone != null) seedPolygon(current.draw, zone)
      else {
        current.draw.setMode('polygon')
        latest.current.onLaid(0, false)
      }
      const onLaying = () => {
        // A road is laid point by point: its last one is told, once it is all there.
        if (current.draw.getMode() === 'polygon' && !laying.isLaying()) report(running)
      }
      current.draw.on('change', onLaying)
      const offShape = onShapeChange(
        current.draw,
        () => started.current === running,
        points => {
          // Just closed: selected at once, so its points can be moved without a click on it first.
          if (!closed.current) {
            closedAt.current = performance.now()
            selectShape(current.draw)
          }
          closed.current = true
          // terra-draw also reports what is not a move, such as a point being picked up.
          if (!sameZone(points, latest.current.stage === 'shaping' ? latest.current.zone : null)) {
            latest.current.onReshaped(points)
          }
        },
      )
      unsubscribe = () => {
        current.draw.off('change', onLaying)
        offShape()
      }
    }

    start()
    // A new style (the page switched to dark or light) comes without terra-draw's layers: start it again on it.
    map.on('style.load', start)
    return () => {
      map.off('style.load', start)
      stop()
    }
  }, [mapRef, loaded, active, revision, report])

  const closeZone = useCallback(() => {
    if (started.current != null) closeShape(started.current.polygon)
  }, [])
  const undoPoint = useCallback(() => {
    const current = started.current
    if (current == null) return
    current.roads.undoLast()
    report(current)
  }, [report])
  const lastSide = useCallback(() => started.current?.roads.lastSide() ?? null, [])
  const layRoad = useCallback(
    (points: ZonePoint[]) => {
      if (started.current == null) return
      started.current.roads.layRoad(points, latest.current.neighbours)
      report(started.current)
    },
    [report],
  )
  const straighten = useCallback(() => {
    if (started.current == null) return
    started.current.roads.straighten()
    report(started.current)
  }, [report])

  useEffect(() => {
    controls.current = { closeZone, undoPoint, lastSide, layRoad, straighten }
    return () => {
      controls.current = null
    }
  }, [controls, closeZone, undoPoint, lastSide, layRoad, straighten])

  // Enter closes the zone, unless it belongs to the field or the button it is pressed on.
  useEffect(() => {
    if (stage !== 'drawing') return
    const onKey = (event: KeyboardEvent) => {
      const onButton = event.target instanceof HTMLElement && event.target.closest('button, a') != null
      if (event.key === 'Enter' && !onButton && !isTyping(event.target)) closeZone()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [stage, closeZone])

  // A tap on a point picks it, one on a side picks that side, one elsewhere lets it go: without a right click, that is how a point is removed.
  useEffect(() => {
    const map = mapRef?.getMap()
    if (map == null || stage !== 'shaping') return
    const onClick = (event: { point: { x: number; y: number } }) => {
      // The click on the first point that closed the zone arrives here too: it picks nothing.
      if (performance.now() - closedAt.current < CLOSING_CLICK_MS) return
      const zone = latest.current.zone ?? []
      const corner = cornerAt(map, zone, event.point)
      onCorner(corner)
      const corners = zone.map(point => map.project([point.lng, point.lat]))
      onSide(corner == null ? sideAt(corners, event.point, pointerReach()) : null)
    }
    map.on('click', onClick)
    return () => {
      map.off('click', onClick)
    }
  }, [mapRef, stage, onCorner, onSide])
}

function cornerAt(map: MapLibreGlMap, zone: ZonePoint[], at: { x: number; y: number }): number | null {
  const near = zone
    .map((point, index) => {
      const { x, y } = map.project([point.lng, point.lat])
      return { index, away: Math.hypot(x - at.x, y - at.y) }
    })
    .filter(({ away }) => away <= PICK_PIXELS)
    .sort((a, b) => a.away - b.away)
  return near[0]?.index ?? null
}

function metresPerPixel(map: MapLibreGlMap): number {
  const { x, y } = map.project(map.getCenter())
  return Math.abs(map.unproject([x, y]).lat - map.unproject([x, y + 1]).lat) * METRES_PER_DEGREE
}

/** The same corners, to the precision terra-draw keeps. */
function sameZone(points: ZonePoint[], zone: ZonePoint[] | null): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-8
  return (
    zone != null &&
    points.length === zone.length &&
    points.every((point, index) => near(point.lat, zone[index].lat) && near(point.lng, zone[index].lng))
  )
}
