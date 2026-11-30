import { describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'
import { passesGate } from '~/tests/helpers/layout-gate'
import { routeContext } from '~/tests/helpers/route-action'

vi.mock('~/shared/infra/db.server', () => ({
  withScope: (_congregationId: number, run: (db: unknown, congregationId: number) => unknown) => run({}, 1),
}))
const state = vi.hoisted(() => ({ kinds: [] as number[] }))
vi.mock('~/features/events/index.server', () => ({ responsibleKindIds: () => Promise.resolve(state.kinds) }))
const { middleware } = await import('./_layout')

// The settings gate runs as middleware so it covers every child's action, not only page loads.
describe('settings layout gate', () => {
  it.each([
    Permission.CanManageUsers,
    Permission.CanViewUsers,
    Permission.CanConfigureCongregation,
    Permission.CanConfigurePermissions,
    Permission.CanSetPioneerGoals,
    Permission.CanManageProgramTemplates,
    Permission.CanManagePrograms,
    Permission.CanConfigureTerritorySettings,
    Permission.CanExportCongregationData,
  ])('admits a caller with %s', async permission => {
    expect(await passesGate(middleware, routeContext([permission]))).toBe(true)
  })

  // A kind's own responsible edits their kinds in « Types d’évènement » (D70).
  it('admits a kind’s responsible holding none of the rights', async () => {
    state.kinds = [4]
    try {
      expect(await passesGate(middleware, routeContext([Permission.CanViewPrograms]))).toBe(true)
    } finally {
      state.kinds = []
    }
  })

  it('refuses a caller with none of the settings parts', async () => {
    expect(await passesGate(middleware, routeContext([Permission.CanViewPublishers, Permission.CanViewPrograms]))).toBe(
      false,
    )
  })
})
