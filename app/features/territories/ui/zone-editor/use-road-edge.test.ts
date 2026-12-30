import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hook = vi.hoisted(() => ({
  states: [] as unknown[],
  refs: [] as { current: unknown }[],
  effects: [] as { deps: unknown[] | undefined; stop?: unknown }[],
  due: [] as (() => void)[],
  at: [0, 0, 0],
}))
// React, as far as the hook needs it: states and refs kept from one render to the next, effects run when they are due.
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const i = hook.at[0]++
    if (!(i in hook.states)) hook.states[i] = initial
    return [
      hook.states[i],
      (next: unknown) => {
        hook.states[i] = next
      },
    ]
  },
  useRef: (current: unknown) => {
    const i = hook.at[1]++
    hook.refs[i] ??= { current }
    return hook.refs[i]
  },
  useCallback: (run: unknown) => run,
  useEffect: (run: () => unknown, deps?: unknown[]) => {
    const i = hook.at[2]++
    const last = hook.effects[i]
    // Functions are made anew at each render here: they don't count.
    if (last?.deps?.every((dep, k) => typeof dep === 'function' || dep === deps?.[k])) return
    hook.due.push(() => {
      if (typeof last?.stop === 'function') last.stop()
      hook.effects[i] = { deps, stop: run() }
    })
  },
}))
vi.mock('./use-zone-editor', () => ({ isTyping: () => false }))
const { useRoadEdge } = await import('./use-road-edge')

const p = (lat: number, lng: number) => ({ lat, lng })
const ZONE = [p(45, 4), p(45, 4.01), p(45.01, 4.01), p(45.01, 4)]
const ROAD = [p(45.0001, 4), p(45.0002, 4.005), p(45.0001, 4.01)]
const FOUND = { found: true, path: ROAD }
const controls = { current: { lastSide: () => [ZONE[0], ZONE[1]], layRoad: vi.fn(), straighten: vi.fn() } }
const listeners = new Map<string, (e: unknown) => void>()

const start = (initial: object) => {
  const editor = {
    stage: 'shaping',
    zone: ZONE as unknown,
    laid: 0,
    endsOnRoad: false,
    changed: false,
    reshapeTo: vi.fn((zone: unknown) => Object.assign(editor, { zone: zone ?? ZONE, changed: zone != null })),
    ...initial,
  }
  const render = (neighbours: unknown[] = []) => {
    for (;;) {
      hook.at = [0, 0, 0]
      const road = useRoadEdge(editor as never, controls as never, neighbours as never)
      const due = hook.due.splice(0)
      if (due.length === 0) return road
      for (const run of due) run()
    }
  }
  return { editor, render }
}
beforeEach(() => {
  Object.assign(hook, { states: [], refs: [], effects: [], due: [], at: [0, 0, 0] })
  vi.clearAllMocks()
  listeners.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(FOUND)),
  )
  vi.stubGlobal('window', {
    addEventListener: (n: string, f: never) => listeners.set(n, f),
    removeEventListener: (n: string) => listeners.delete(n),
  })
})
afterEach(() => vi.unstubAllGlobals())
const NEW = [...ROAD, ZONE[2], ZONE[3]]

describe('useRoadEdge', () => {
  it.each([
    [false, null],
    [true, ZONE],
  ])('puts the road in the side picked, and takes it back (zone already changed: %s)', async (changed, back) => {
    const { editor, render } = start({ changed })
    render().pick(0)
    expect(render().side).toEqual([ZONE[0], ZONE[1]])
    await render().find()
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string)).toEqual({ from: ZONE[0], to: ZONE[1] })
    expect(editor.reshapeTo).not.toHaveBeenCalled()
    render().apply()
    expect(editor.reshapeTo).toHaveBeenLastCalledWith(NEW)
    const after = render()
    expect(after).toMatchObject({ side: null, search: { status: 'idle' }, canStraighten: true })
    after.straighten()
    expect(editor.reshapeTo).toHaveBeenLastCalledWith(back)
    expect(render().canStraighten).toBe(false)
  })
  it('offers no way back once the zone has moved since', async () => {
    const { editor, render } = start({})
    render().pick(0)
    await render().find()
    render().apply()
    render()
    editor.zone = [...NEW]
    expect(render().canStraighten).toBe(false)
  })
  it('drops the road when the zone changes', async () => {
    const { editor, render } = start({})
    render().pick(0)
    await render().find()
    expect(render().search.status).toBe('found')
    editor.zone = [...ZONE]
    expect(render()).toMatchObject({ side: null, search: { status: 'idle' } })
  })
  it('gives up the road, not the drawing, on Escape', async () => {
    const { render } = start({})
    render().pick(0)
    await render().find()
    render()
    const event = { key: 'Escape', target: null, stopPropagation: vi.fn() }
    listeners.get('keydown')?.(event)
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(render().search.status).toBe('idle')
    expect(listeners.size).toBe(0)
  })
  it('lays the road in place of the last side while drawing', async () => {
    const { render } = start({ stage: 'drawing', zone: null, laid: 1 })
    expect(render().available).toBe(false)
    const { render: two, editor } = start({ stage: 'drawing', zone: null, laid: 2 })
    expect(two().available).toBe(true)
    await two().find()
    two().apply()
    expect(controls.current.layRoad).toHaveBeenCalledWith(ROAD)
    expect(editor.reshapeTo).not.toHaveBeenCalled()
  })
  it('keeps a corner stuck to a neighbour', async () => {
    const { render } = start({})
    const near = [{ id: 1, number: 'D', zone: [ZONE[0], p(44.9, 4), p(44.9, 3.9)] }]
    render(near).pick(0)
    await render(near).find()
    expect(render(near).search).toEqual({ status: 'found', points: [ZONE[0], ...ROAD] })
  })

  it('has no side to show once the zone has fewer corners', () => {
    const { editor } = start({})
    const once = () => {
      hook.at = [0, 0, 0]
      return useRoadEdge(editor as never, controls as never, [])
    }
    once()
    for (const run of hook.due.splice(0)) run()
    once().pick(3)
    expect(once().side).toEqual([ZONE[3], ZONE[0]])
    editor.zone = ZONE.slice(0, 3)
    // This render comes before any effect has run.
    expect(once().side).toBeNull()
  })

  it.each([
    ['no road joins the points', () => Response.json({ found: false, why: 'no-road' }), 'no-road'],
    ['the points are too far apart', () => Response.json({ found: false, why: 'too-far' }), 'too-far'],
    ['the base map can’t be read', () => Response.json({ error: 'no_base_map' }, { status: 503 }), 'failed'],
    ['the session is over', () => new Response('<html></html>'), 'failed'],
  ])('says when %s', async (_what, response, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', async () => response())
    const { render } = start({})
    render().pick(0)
    await render().find()
    expect(render().search).toEqual({ status })
  })

  it.each([
    ['comes', (settle: (response: Response) => void) => settle(Response.json(FOUND))],
    ['fails', (_: unknown, fail: (reason: Error) => void) => fail(new Error('aborted'))],
  ])('ignores an answer that %s once the search was given up', async (_what, end) => {
    let finish: () => void = () => undefined
    vi.stubGlobal('fetch', () => new Promise<Response>((settle, fail) => (finish = () => end(settle, fail))))
    const { render } = start({})
    render().pick(0)
    const finding = render().find()
    expect(render().search).toEqual({ status: 'loading' })
    render().cancel()
    finish()
    await finding
    expect(render().search).toEqual({ status: 'idle' })
  })
})
