import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'

const contexts = vi.hoisted(() => ({ permissionsContext: Symbol('permissions') }))
const findFirst = vi.hoisted(() => vi.fn())
vi.mock('~/shared/auth/route-context.server', () => ({
  ...contexts,
  requirePermission: (granted: Set<string>, needed: string) => {
    if (!granted.has(needed)) throw new Response(null, { status: 403 })
  },
  withScopeFromContext: (_context: unknown, run: (db: unknown, congregationId: number) => unknown) =>
    run({ territory: { findFirst } }, 10),
}))
vi.mock('~/features/settings/index.server', () => ({ getPhoneTerritoryActive: async () => true }))
const previewTerritoryZone = vi.hoisted(() => vi.fn())
vi.mock('~/features/territories/server/territory-zone-preview.queries', () => ({ previewTerritoryZone }))

const { Permission } = await import('~/shared/types/permission')
const { action } = await import('./zone-preview')

const ZONE = [
  { lat: 45, lng: 4 },
  { lat: 45, lng: 4.1 },
  { lat: 45.1, lng: 4.1 },
  { lat: 45.1, lng: 4 },
]
let granted: Set<string>
const ask = (body: string) =>
  action({
    request: new Request('http://localhost/x', { method: 'POST', body }),
    context: { get: () => granted },
  } as never) as Promise<{ init: ResponseInit }>
const asked = (over: object = {}) =>
  ask(JSON.stringify({ territoryId: 7, kind: TerritoryKindKey.Classical, zone: ZONE, ...over }))

beforeEach(() => {
  granted = new Set([Permission.CanManageTerritories])
  findFirst.mockReset().mockResolvedValue({ kind: { key: TerritoryKindKey.Commerces } })
  previewTerritoryZone.mockReset().mockResolvedValue({ entrances: [], entering: [], leaving: [] })
})

describe('the preview of a zone', () => {
  it('goes by the type the territory has, not the one the page says', async () => {
    await asked()
    expect(previewTerritoryZone.mock.lastCall?.[1]).toMatchObject({ territoryId: 7, type: TerritoryKindKey.Commerces })
  })

  it('goes by the type chosen for a territory not created yet', async () => {
    await asked({ territoryId: null })
    expect(previewTerritoryZone.mock.lastCall?.[1]).toMatchObject({ type: TerritoryKindKey.Classical })
    expect(findFirst).not.toHaveBeenCalled()
  })

  it('knows no territory outside the congregation', async () => {
    findFirst.mockResolvedValue(null)
    expect((await asked()).init.status).toBe(404)
    expect(findFirst.mock.lastCall?.[0].where).toEqual({ id: 7, congregationId: 10 })
    expect(previewTerritoryZone).not.toHaveBeenCalled()
  })

  it.each([
    ['what is not JSON', () => ask('{')],
    ['another shape', () => asked({ zone: 'x' })],
    ['a zone that crosses itself', () => asked({ zone: [ZONE[0], ZONE[2], ZONE[1], ZONE[3]] })],
  ])('refuses %s', async (_what, send) => {
    expect((await send()).init.status).toBe(400)
    expect(previewTerritoryZone).not.toHaveBeenCalled()
  })

  it('is for those who manage the territories', async () => {
    granted = new Set([Permission.CanViewTerritories])
    await expect(asked()).rejects.toMatchObject({ status: 403 })
  })
})
