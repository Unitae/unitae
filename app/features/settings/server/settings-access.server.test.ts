import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// What decides the parts of Réglages a viewer sees: their rights, and whether they answer for some event kind (D70).
// What the caller answers for is read once per request, and a failed read answers nothing.

const state = vi.hoisted(() => ({ kinds: false, schedules: false, asked: 0, fails: false }))
const warn = vi.hoisted(() => vi.fn())

vi.mock('~/features/events/index.server', () => ({
  programmeResponsibilities: () => {
    state.asked += 1
    return state.fails
      ? Promise.reject(new Error('down'))
      : Promise.resolve({ schedules: state.schedules, kinds: state.kinds })
  },
}))
vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext: 'account',
  permissionsContext: 'permissions',
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) => fn({}, 1),
}))
vi.mock('~/shared/infra/logger.server', () => ({ createLogger: () => ({ warn, info: vi.fn() }) }))

const { responsibilitiesOf, settingsAccessOf } = await import('./settings-access.server')

const contextWith = (permissions: Permission[]) =>
  ({
    get: (key: string) => (key === 'permissions' ? new Set(permissions) : { id: 7 }),
  }) as never

beforeEach(() => {
  Object.assign(state, { kinds: false, schedules: false, asked: 0, fails: false })
  warn.mockReset()
})

describe('settingsAccessOf', () => {
  it('says whether the viewer answers for some kind', async () => {
    state.kinds = true
    expect((await settingsAccessOf(contextWith([]))).answersForKinds).toBe(true)
    state.kinds = false
    expect((await settingsAccessOf(contextWith([]))).answersForKinds).toBe(false)
  })

  it('asks nothing of a templates’ manager, who sees every kind', async () => {
    const access = await settingsAccessOf(contextWith([Permission.CanManageProgramTemplates]))
    expect(access.answersForKinds).toBeUndefined()
    expect(state.asked).toBe(0)
  })
})

describe('responsibilitiesOf', () => {
  it('reads once per request, whoever asks', async () => {
    const context = contextWith([])
    state.schedules = true
    // A schedule template's responsible answers for no kind: « Types d’évènement » stays closed to them.
    expect((await settingsAccessOf(context)).answersForKinds).toBe(false)
    await settingsAccessOf(context)
    expect(await responsibilitiesOf(context)).toEqual({ schedules: true, kinds: false })
    expect(state.asked).toBe(1)
    await responsibilitiesOf(contextWith([]))
    expect(state.asked).toBe(2)
  })

  it('answers nothing, and says so, when the read fails', async () => {
    state.fails = true
    expect(await responsibilitiesOf(contextWith([]))).toEqual({ schedules: false, kinds: false })
    expect(warn).toHaveBeenCalled()
  })
})
