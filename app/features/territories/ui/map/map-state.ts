// What a map frame shows over its map: loading, the map itself, or « Le fond de carte ne répond pas ». Shared by the
// territory maps on MapLibre.

export type MapState = 'loading' | 'ready' | 'failed'
export type MapEvent = 'ready' | 'failed' | 'retry'

/**
 * The frame's state after an event. A failure sticks until the reader retries: when the tiles fail on first load,
 * MapLibre reports the errors and then goes idle, and that idle must not hide the failure.
 */
export function mapStateAfter(state: MapState, event: MapEvent): MapState {
  if (event === 'retry') return 'loading'
  if (event === 'failed') return 'failed'
  return state === 'failed' ? 'failed' : 'ready'
}

/** How MapLibre words the failure of its worker, which carries no other mark. */
const WORKER_FAILED = 'Worker failed to load'

/**
 * Whether an error MapLibre reports leaves the base map undrawn: a tile the instance failed to serve, or MapLibre's
 * worker, which draws every tile. Not a missing glyph, not an empty tile outside the area.
 */
export function baseMapFailed(error: Error & { status?: number; url?: string }): boolean {
  if (error.message.startsWith(WORKER_FAILED)) return true
  return (
    error.url?.includes('/map/tiles/') === true && (error.status == null || error.status === 0 || error.status >= 500)
  )
}
