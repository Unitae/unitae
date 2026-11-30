import { describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// What decides the parts of Réglages a viewer sees: their rights, and whether they answer for some event kind (D70).

const state = vi.hoisted(() => ({ kinds: [] as number[], asked: 0 }))

vi.mock('~/features/events/index.server', () => ({
  responsibleKindIds: () => {
    state.asked += 1
    return Promise.resolve(state.kinds)
  },
}))
vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext: 'account',
  permissionsContext: 'permissions',
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) => fn({}, 1),
}))

const { settingsAccessOf } = await import('./settings-access.server')

const contextWith = (permissions: Permission[]) =>
  ({
    get: (key: string) => (key === 'permissions' ? new Set(permissions) : { id: 7 }),
  }) as never

describe('settingsAccessOf', () => {
  it('says whether the viewer answers for some kind', async () => {
    state.kinds = [4]
    expect((await settingsAccessOf(contextWith([]))).answersForKinds).toBe(true)
    state.kinds = []
    expect((await settingsAccessOf(contextWith([]))).answersForKinds).toBe(false)
  })

  it('asks nothing of a templates’ manager, who sees every kind', async () => {
    state.asked = 0
    const access = await settingsAccessOf(contextWith([Permission.CanManageProgramTemplates]))
    expect(access.answersForKinds).toBeUndefined()
    expect(state.asked).toBe(0)
  })
})
