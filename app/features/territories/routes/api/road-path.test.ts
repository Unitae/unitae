import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/logger.server', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('~/shared/auth/route-context.server', () => ({
  permissionsContext: Symbol('permissions'),
  requirePermission: (granted: Set<string>, needed: string) => {
    if (!granted.has(needed)) throw new Response(null, { status: 403 })
  },
}))
const findRoadPath = vi.hoisted(() => vi.fn())
vi.mock('~/features/territories/server/road-path.server', () => ({ findRoadPath }))

const { Permission } = await import('~/shared/types/permission')
const { action } = await import('./road-path')

const SIDE = { from: { lat: 45.75, lng: 4.83 }, to: { lat: 45.76, lng: 4.84 } }
let granted: Set<string>
const ask = (body: unknown) =>
  action({
    request: new Request('http://localhost/x', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    context: { get: () => granted },
  } as never)

beforeEach(() => {
  granted = new Set([Permission.CanManageTerritories])
  findRoadPath.mockReset().mockResolvedValue({ found: false, why: 'no-road' })
})

describe('the road beside an edge', () => {
  it('answers for the two points', async () => {
    expect(await ask(SIDE)).toEqual({ found: false, why: 'no-road' })
    expect(findRoadPath).toHaveBeenCalledWith(SIDE.from, SIDE.to)
  })

  it('is for those who manage the territories', async () => {
    granted = new Set([Permission.CanViewTerritories])
    await expect(ask(SIDE)).rejects.toMatchObject({ status: 403 })
    expect(findRoadPath).not.toHaveBeenCalled()
  })

  it.each([
    ['another shape', { from: SIDE.from }],
    ['a place off the map', { ...SIDE, to: { lat: 95, lng: 4 } }],
    ['a longitude past the edge of the map', { ...SIDE, to: { lat: 45, lng: 200 } }],
    ['what is not JSON', '{no'],
  ])('refuses %s', async (_what, body) => {
    expect(await ask(body)).toMatchObject({ init: { status: 400 } })
  })

  it('says it can’t answer without a base map, or when it can’t be read', async () => {
    findRoadPath.mockResolvedValueOnce(null)
    expect(await ask(SIDE)).toMatchObject({ init: { status: 503 } })
    findRoadPath.mockRejectedValueOnce(new Error('gone'))
    expect(await ask(SIDE)).toMatchObject({ init: { status: 503 } })
  })
})
