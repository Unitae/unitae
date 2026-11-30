import { beforeEach, describe, expect, it, vi } from 'vitest'

// What the caller answers for is read once per request (the shell, the help and Réglages share it), and a failed read
// answers nothing.

const state = vi.hoisted(() => ({ kinds: false, schedules: false, asked: 0, fails: false }))
const warn = vi.hoisted(() => vi.fn())

vi.mock('./programme-responsibilities.server', () => ({
  programmeResponsibilities: () => {
    state.asked += 1
    return state.fails
      ? Promise.reject(new Error('down'))
      : Promise.resolve({ schedules: state.schedules, kinds: state.kinds })
  },
}))
vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext: 'account',
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) => fn({}, 1),
}))
vi.mock('~/shared/infra/logger.server', () => ({ createLogger: () => ({ warn, info: vi.fn() }) }))

const { answersForProgrammesOf, responsibilitiesOf } = await import('./programme-responsibilities-of.server')

const context = () => ({ get: () => ({ id: 7 }) }) as never

beforeEach(() => {
  Object.assign(state, { kinds: false, schedules: false, asked: 0, fails: false })
  warn.mockReset()
})

describe('responsibilitiesOf', () => {
  it('reads once per request, whoever asks', async () => {
    const request = context()
    state.schedules = true
    expect(await responsibilitiesOf(request)).toEqual({ schedules: true, kinds: false })
    await answersForProgrammesOf(request)
    expect(state.asked).toBe(1)
    await responsibilitiesOf(context())
    expect(state.asked).toBe(2)
  })

  it('answers nothing, and says so, when the read fails', async () => {
    state.fails = true
    expect(await responsibilitiesOf(context())).toEqual({ schedules: false, kinds: false })
    expect(warn).toHaveBeenCalled()
  })
})

describe('answersForProgrammesOf', () => {
  it.each([
    { schedules: true, kinds: false, answers: true },
    { schedules: false, kinds: true, answers: true },
    { schedules: false, kinds: false, answers: false },
  ])('answers $answers for schedules $schedules, kinds $kinds', async ({ schedules, kinds, answers }) => {
    Object.assign(state, { schedules, kinds })
    expect(await answersForProgrammesOf(context())).toBe(answers)
  })
})
