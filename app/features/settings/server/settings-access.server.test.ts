import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// What decides the parts of Réglages a viewer sees: their rights, and whether they answer for some event kind (D70),
// read once per request by the events feature (faked here).

const state = vi.hoisted(() => ({ kinds: false, schedules: false, asked: 0 }))

vi.mock('~/features/events/index.server', () => ({
  responsibilitiesOf: () => {
    state.asked += 1
    return Promise.resolve({ schedules: state.schedules, kinds: state.kinds })
  },
}))
vi.mock('~/shared/auth/route-context.server', () => ({ permissionsContext: 'permissions' }))

const { settingsAccessOf } = await import('./settings-access.server')

const contextWith = (permissions: Permission[]) => ({ get: () => new Set(permissions) }) as never

beforeEach(() => {
  Object.assign(state, { kinds: false, schedules: false, asked: 0 })
})

describe('settingsAccessOf', () => {
  it('says whether the viewer answers for some kind, never for a schedule template alone', async () => {
    state.kinds = true
    expect((await settingsAccessOf(contextWith([]))).answersForKinds).toBe(true)
    state.kinds = false
    state.schedules = true
    expect((await settingsAccessOf(contextWith([]))).answersForKinds).toBe(false)
  })

  it('asks nothing of a templates’ manager, who sees every kind', async () => {
    const access = await settingsAccessOf(contextWith([Permission.CanManageProgramTemplates]))
    expect(access.answersForKinds).toBeUndefined()
    expect(state.asked).toBe(0)
  })
})
