import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { ZonePreviewState } from './use-zone-preview'

let effect: () => undefined | (() => void)
let state: ZonePreviewState
vi.mock('react', () => ({
  useState: (initial: ZonePreviewState) => [
    initial,
    (next: ZonePreviewState | ((previous: ZonePreviewState) => ZonePreviewState)) => {
      state = typeof next === 'function' ? next(state) : next
    },
  ],
  useEffect: (run: typeof effect) => {
    effect = run
  },
}))
const { useZonePreview } = await import('./use-zone-preview')

const ZONE = [
  { lat: 45, lng: 4 },
  { lat: 45, lng: 4.1 },
  { lat: 45.1, lng: 4.1 },
]
const PREVIEW = { entrances: [], entering: [], leaving: [] }
const run = (zone: typeof ZONE | null) => {
  useZonePreview(zone, 7, TerritoryKindKey.Classical, 0)
  return effect()
}
const answers = (response: () => Promise<Response>) => {
  const fetched = vi.fn(response)
  vi.stubGlobal('fetch', fetched)
  return fetched
}

beforeEach(() => {
  vi.useFakeTimers()
  state = { status: 'idle', answer: null }
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useZonePreview', () => {
  it('keeps the answer with the zone it is about', async () => {
    answers(async () => Response.json(PREVIEW))
    run(ZONE)
    expect(state.status).toBe('loading')
    await vi.advanceTimersByTimeAsync(300)
    expect(state).toEqual({ status: 'ready', answer: { zone: ZONE, preview: PREVIEW } })
  })

  it('knows nothing once the server fails', async () => {
    state = { status: 'ready', answer: { zone: ZONE, preview: PREVIEW } }
    answers(async () => new Response(null, { status: 500 }))
    run(ZONE)
    await vi.advanceTimersByTimeAsync(300)
    expect(state).toEqual({ status: 'failed', answer: null })
  })

  it('ignores an answer that comes after the zone moved again', async () => {
    let settle: (response: Response) => void = () => undefined
    answers(() => new Promise(resolve => (settle = resolve)))
    const leave = run(ZONE)
    await vi.advanceTimersByTimeAsync(300)
    leave?.()
    settle(Response.json(PREVIEW))
    await vi.advanceTimersByTimeAsync(10)
    expect(state).toEqual({ status: 'loading', answer: null })
  })

  it('asks nothing without a zone, or about a shape that is not one', async () => {
    const fetched = answers(async () => Response.json(PREVIEW))
    run(null)
    run(ZONE.slice(0, 2))
    await vi.advanceTimersByTimeAsync(300)
    expect(fetched).not.toHaveBeenCalled()
    expect(state).toEqual({ status: 'idle', answer: null })
  })
})
