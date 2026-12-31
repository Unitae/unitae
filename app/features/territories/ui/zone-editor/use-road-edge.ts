import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'

import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { edgeAlong, type RoadAnswer, sideOf, withRoad, type ZoneSide } from '~/features/territories/model/zone-road'
import type { NeighbourZone } from '~/features/territories/model/zoning.type'
import { isTyping, type useZoneEditor } from './use-zone-editor'
import type { ZoneDrawingControls } from './ZoneMap'

/** The server gives up reading the base map before this. */
const TIMEOUT_MS = 10_000

export type RoadSearch =
  { status: 'idle' | 'loading' | 'failed' | 'no-road' | 'too-far' } | { status: 'found'; points: ZonePoint[] }

const IDLE: RoadSearch = { status: 'idle' }

async function askRoad([from, to]: ZoneSide, signal: AbortSignal): Promise<RoadAnswer> {
  const response = await fetch('/territories/api/road-path', {
    method: 'POST',
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to }),
  })
  if (!response.ok) throw new Error(`road path: ${response.status}`)
  return (await response.json()) as RoadAnswer
}

/**
 * Making one side of the zone follow a road: the side clicked while its points are moved, the last one laid while it
 * is drawn. The road found is shown first, and nothing changes until it is applied.
 */
export function useRoadEdge(
  editor: ReturnType<typeof useZoneEditor>,
  controls: RefObject<ZoneDrawingControls | null>,
  neighbours: NeighbourZone[],
) {
  const { stage, zone, laid } = editor
  /** The side picked, and the zone it is a side of: its index means nothing in another. */
  const [picked, setPicked] = useState<{ zone: ZonePoint[]; index: number } | null>(null)
  const [search, setSearch] = useState<RoadSearch>(IDLE)
  /** The zone a road was just put in, and the one before it (null: the saved one), to go back to the straight line. */
  const [applied, setApplied] = useState<{ after: ZonePoint[]; before: ZonePoint[] | null } | null>(null)
  const asking = useRef<AbortController | null>(null)

  const cancel = useCallback(() => {
    asking.current?.abort()
    setSearch(IDLE)
  }, [])
  const pick = useCallback(
    (index: number | null) => {
      setPicked(zone == null || index == null ? null : { zone, index })
      cancel()
    },
    [cancel, zone],
  )
  // A road is about the zone it was looked for in: any change to that zone drops it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what the road depends on
  useEffect(() => pick(null), [stage, zone, laid, pick])
  useEffect(() => () => asking.current?.abort(), [])

  // Escape drops the road shown before it gives up the drawing, whose own handler never sees the key.
  const busy = search.status === 'found' || search.status === 'loading'
  useEffect(() => {
    if (!busy) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isTyping(event.target)) return
      event.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [busy, cancel])

  const side = stage === 'shaping' && picked != null && picked.zone === zone ? sideOf(picked.zone, picked.index) : null

  return {
    side,
    pick,
    search,
    available: side != null || (stage === 'drawing' && laid >= 2 && !editor.endsOnRoad),
    find: async () => {
      const ends = stage === 'drawing' ? controls.current?.lastSide() : side
      if (ends == null) return
      asking.current?.abort()
      const abort = new AbortController()
      asking.current = abort
      setSearch({ status: 'loading' })
      try {
        const answer = await askRoad(ends, abort.signal)
        if (abort.signal.aborted) return
        setSearch(
          answer.found ? { status: 'found', points: edgeAlong(ends, answer.path, neighbours) } : { status: answer.why },
        )
      } catch (failure) {
        if (abort.signal.aborted) return
        // biome-ignore lint/suspicious/noConsole: no client error reporter exists, the console is the only trace
        console.error('looking for a road failed', failure)
        setSearch({ status: 'failed' })
      }
    },
    cancel,
    apply: () => {
      if (search.status !== 'found') return
      if (stage === 'drawing') controls.current?.layRoad(search.points)
      else if (picked != null && picked.zone === zone) {
        const after = withRoad(zone, picked.index, search.points)
        setApplied({ after, before: editor.changed ? zone : null })
        editor.reshapeTo(after)
      }
      cancel()
    },
    canStraighten: stage === 'drawing' ? editor.endsOnRoad : stage === 'shaping' && applied?.after === zone,
    straighten: () => {
      if (stage === 'drawing') controls.current?.straighten()
      else if (applied != null) editor.reshapeTo(applied.before)
    },
  }
}

export type RoadEdge = ReturnType<typeof useRoadEdge>
