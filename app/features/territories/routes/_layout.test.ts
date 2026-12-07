import { describe, expect, it } from 'vitest'
import { Permission } from '~/shared/types/permission'
import { passesGate } from '~/tests/helpers/layout-gate'
import { routeContext } from '~/tests/helpers/route-action'
import { middleware as territoriesMiddleware } from './_layout'
import { middleware as prospectionMiddleware } from './prospection/list'
import { middleware as syncMiddleware } from './prospection/sync-buildings'
import { middleware as syncStatusMiddleware } from './prospection/sync-status'
import { middleware as splitToolMiddleware } from './split-tool/batch'

// The territory gates run as middleware so they cover every child's action, not only page loads.
describe('territories layout gate', () => {
  it.each([Permission.CanViewTerritories, Permission.CanViewProspection])('admits a caller with %s', async p => {
    expect(await passesGate(territoriesMiddleware, routeContext([p]))).toBe(true)
  })

  it('refuses a caller without a territory permission', async () => {
    expect(await passesGate(territoriesMiddleware, routeContext([Permission.CanViewPublishers]))).toBe(false)
  })
})

describe('prospection gate', () => {
  it.each([
    ['the list', prospectionMiddleware],
    ['the sync', syncMiddleware],
    ['the sync status', syncStatusMiddleware],
  ])('lets a caller who views prospection reach %s', async (_name, middleware) => {
    expect(await passesGate(middleware, routeContext([Permission.CanViewProspection]))).toBe(true)
  })

  it.each([
    ['the list', prospectionMiddleware],
    ['the sync', syncMiddleware],
    ['the sync status', syncStatusMiddleware],
  ])('keeps a caller who does not out of %s', async (_name, middleware) => {
    expect(await passesGate(middleware, routeContext([Permission.CanViewTerritories]))).toBe(false)
  })
})

describe('split-tool gate', () => {
  it('admits a caller who plans splits', async () => {
    expect(await passesGate(splitToolMiddleware, routeContext([Permission.CanPlanTerritorySplits]))).toBe(true)
  })

  it('refuses a caller who does not', async () => {
    expect(await passesGate(splitToolMiddleware, routeContext([Permission.CanViewTerritories]))).toBe(false)
  })
})
