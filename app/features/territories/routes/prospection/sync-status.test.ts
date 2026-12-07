import { describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'
import { passesGate } from '~/tests/helpers/layout-gate'
import { respond, routeContext } from '~/tests/helpers/route-action'
import { loader, middleware } from './sync-status'

// What the status line polls: the latest run's state from the caller's congregation, and nothing to callers without
// the prospection right. The database is stood in for by the rows a congregation would hold.
const { rows } = vi.hoisted(() => ({ rows: { latest: null as null | Record<string, unknown> } }))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) =>
    fn({ buildingSync: { findFirst: () => Promise.resolve(rows.latest) } }, 1),
}))

const args = (permissions: Permission[]) =>
  ({
    request: new Request('https://unitae.example.test/territories/buildings/sync-status'),
    params: {},
    context: routeContext(permissions),
  }) as never

describe('sync status gate', () => {
  it('lets a caller who views prospection read the state', async () => {
    expect(await passesGate(middleware, routeContext([Permission.CanViewProspection]))).toBe(true)
  })

  it('keeps a caller who does not out', async () => {
    expect(await passesGate(middleware, routeContext([Permission.CanViewTerritories]))).toBe(false)
  })
})

describe('sync status loader', () => {
  it('refuses a caller without the prospection right', async () => {
    rows.latest = null
    const response = await respond(() => loader(args([Permission.CanViewTerritories])))

    expect(response.status).toBe(302)
  })

  it('answers that no sync has run', async () => {
    rows.latest = null

    expect(await loader(args([Permission.CanViewProspection]))).toEqual({ run: null })
  })

  it('answers the state of the latest run only', async () => {
    rows.latest = { id: 12, status: 'Running', progress: 40, updatedAt: new Date() }

    expect(await loader(args([Permission.CanViewProspection]))).toEqual({
      run: { id: 12, status: 'Running', progress: 40 },
    })
  })
})
