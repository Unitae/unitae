import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// One render of the hook, whose states are read back by the order it declares them.
const states = vi.hoisted((): unknown[] => [])
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const index = states.push(initial) - 1
    return [initial, (next: unknown) => (states[index] = next)]
  },
  useEffect: () => undefined,
  useCallback: (run: unknown) => run,
  useRef: (current: unknown) => ({ current }),
}))
vi.mock('./use-zone-editor', () => ({ isTyping: () => false }))
const { useRoadEdge } = await import('./use-road-edge')

const SIDE = [
  { lat: 45, lng: 4 },
  { lat: 45, lng: 4.01 },
]
const ROAD = [SIDE[0], { lat: 45.0001, lng: 4.005 }, SIDE[1]]
const search = () => states[1]

/** The hook while a zone is drawn, its last two points laid. */
const drawing = () => {
  const editor = { stage: 'drawing', zone: null, laid: 2, endsOnRoad: false, changed: false }
  return useRoadEdge(editor as never, { current: { lastSide: () => SIDE } } as never, [])
}
const answers = (response: () => Promise<Response>) => vi.stubGlobal('fetch', vi.fn(response))

beforeEach(() => {
  states.length = 0
})
afterEach(() => vi.unstubAllGlobals())

describe('useRoadEdge', () => {
  it('shows the road found, without applying it', async () => {
    answers(async () => Response.json({ found: true, path: ROAD }))
    await drawing().find()
    expect(search()).toEqual({ status: 'found', points: ROAD })
  })

  it.each([
    ['no road joins the points', async () => Response.json({ found: false, why: 'no-road' }), 'no-road'],
    ['the points are too far apart', async () => Response.json({ found: false, why: 'too-far' }), 'too-far'],
    ['the base map can’t be read', async () => new Response(null, { status: 503 }), 'failed'],
  ])('says when %s', async (_what, response, status) => {
    answers(response)
    await drawing().find()
    expect(search()).toEqual({ status })
  })

  it('ignores an answer that comes once the search was given up', async () => {
    let settle: (response: Response) => void = () => undefined
    answers(() => new Promise(resolve => (settle = resolve)))
    const road = drawing()
    const finding = road.find()
    expect(search()).toEqual({ status: 'loading' })
    road.cancel()
    settle(Response.json({ found: true, path: ROAD }))
    await finding
    expect(search()).toEqual({ status: 'idle' })
  })
})
