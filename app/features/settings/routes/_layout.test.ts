import { describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'
import { passesGate } from '~/tests/helpers/layout-gate'
import { routeContext } from '~/tests/helpers/route-action'

vi.mock('~/shared/infra/db.server', () => ({
  withScope: (_congregationId: number, run: (db: unknown, congregationId: number) => unknown) => run({}, 1),
}))
const state = vi.hoisted(() => ({ kinds: [] as number[], fails: false }))
// What the caller answers for, read by the events feature's own helper (with its fallback) over a faked read.
vi.mock('~/features/events/server/programme-responsibilities.server', () => ({
  programmeResponsibilities: () =>
    state.fails
      ? Promise.reject(new Error('down'))
      : Promise.resolve({ schedules: false, kinds: state.kinds.length > 0 }),
}))
vi.mock('~/features/events/index.server', async () => ({
  responsibilitiesOf: (await import('~/features/events/server/programme-responsibilities-of.server'))
    .responsibilitiesOf,
}))
const { loader, middleware } = await import('./_layout')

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

// The column lists « Types d’évènement » to a kind's responsible; a failed read lists only what their rights open.
describe('settings layout column', () => {
  const keys = async () => {
    const { groups } = (await loader({ context: routeContext([Permission.CanManageUsers]) } as never)) as {
      groups: { entries: { key: string }[] }[]
    }
    return groups.flatMap(group => group.entries.map(entry => entry.key))
  }

  it('lists the types to a kind’s responsible, and falls back to their rights when the read fails', async () => {
    state.kinds = [4]
    try {
      expect(await keys()).toContain('templates')
      state.fails = true
      expect(await keys()).not.toContain('templates')
      expect(await keys()).toContain('users')
    } finally {
      state.kinds = []
      state.fails = false
    }
  })
})
