import { useEffect, useState } from 'react'

import type { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { type ZonePoint, zoneProblem } from '~/features/territories/model/territory-zone'
import type { ZonePreview } from '~/features/territories/model/zone-preview'

/** A point being dragged moves the zone many times a second: the server is asked once it rests. */
const REST_MS = 250

export interface ZonePreviewState {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  /** The last answer. While a new one loads it stays, so the page does not blink at each point moved. */
  preview: ZonePreview | null
}

const IDLE: ZonePreviewState = { status: 'idle', preview: null }

/** What saving this zone would do, asked again each time it changes. Null, or not a zone: nothing to say. */
export function useZonePreview(zone: ZonePoint[] | null, territoryId: number | null, kind: TerritoryKindKey) {
  const [state, setState] = useState<ZonePreviewState>(IDLE)

  useEffect(() => {
    if (zone == null || zoneProblem(zone) != null) {
      setState(IDLE)
      return
    }
    setState(previous => ({ ...previous, status: 'loading' }))
    const abort = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/territories/api/zone-preview', {
          method: 'POST',
          signal: abort.signal,
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ territoryId, kind, zone }),
        })
        if (!response.ok) throw new Error(`zone preview: ${response.status}`)
        const preview = (await response.json()) as ZonePreview
        if (!abort.signal.aborted) setState({ status: 'ready', preview })
      } catch {
        // The zone can still be saved: only what it would change is not known.
        if (!abort.signal.aborted) setState({ status: 'failed', preview: null })
      }
    }, REST_MS)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [zone, territoryId, kind])

  return state
}
