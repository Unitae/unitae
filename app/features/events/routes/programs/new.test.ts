import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// « Une seule date » answers its kind's questions in the transaction that creates the meeting (D15, D60): a refused
// answer rolls the creation back and names its question. The scope is a fake transaction that commits only when its
// work returns.

const state = vi.hoisted(() => ({
  refused: null as { fieldId: number; reason: string } | null,
  outcome: '' as '' | 'committed' | 'rolled back',
  saved: [] as { keepGiven?: boolean }[],
  fillsInForm: false,
  asked: [] as unknown[][],
  created: [] as unknown[],
  failsOn: null as Error | null,
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: async (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) => {
    try {
      const result = await fn({}, 1)
      state.outcome = 'committed'
      return result
    } catch (error) {
      state.outcome = 'rolled back'
      throw error
    }
  },
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: () => Promise.resolve({ flash: () => undefined }),
  commitSession: () => Promise.resolve('session'),
}))
vi.mock('~/features/events/server/events-auth.server', () => ({ canManageAnyProgram: () => Promise.resolve(true) }))
vi.mock('~/features/events/server/in-form-schedules.queries', () => ({
  kindFillsInForm: (...args: unknown[]) => {
    state.asked.push(args)
    return Promise.resolve(state.fillsInForm)
  },
}))
vi.mock('~/features/events/server/programme-creation.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/features/events/server/programme-creation.server')>()),
  createProgrammeOnDay: (_db: unknown, input: unknown) => {
    state.created.push(input)
    return state.failsOn == null ? Promise.resolve({ id: 50 }) : Promise.reject(state.failsOn)
  },
}))
vi.mock('./events/_event-field-answers.server', async importOriginal => ({
  ...(await importOriginal<typeof import('./events/_event-field-answers.server')>()),
  saveEventFieldAnswers: (...args: unknown[]) => {
    state.saved.push(args[5] as { keepGiven?: boolean })
    return Promise.resolve(state.refused)
  },
}))

const { formRequest, respond, routeContext } = await import('~/tests/helpers/route-action')
const { action } = await import('./new')
const { ValidationError } = await import('~/shared/errors/app-error.server')

const post = () =>
  action({
    request: formRequest('http://localhost/programs/new', {
      mode: 'single',
      templateId: '3',
      day: '2099-03-04',
      'field-12': 'ftp://x',
    }),
    context: routeContext([Permission.CanManagePrograms]),
    params: {},
  } as never)

beforeEach(() => {
  state.refused = null
  state.outcome = ''
  state.saved = []
  state.fillsInForm = false
  state.asked = []
  state.created = []
  state.failsOn = null
})

describe('creating a single meeting with its answers', () => {
  it('creates it and goes to its page, leaving the answers already given when a question is left blank', async () => {
    const response = await respond(post)
    expect(response.headers.get('Location')).toBe('/programs/events/50')
    expect(state.outcome).toBe('committed')
    expect(state.saved).toEqual([{ keepGiven: true }])
  })

  it('answers 400 under the refused question, saying why, and rolls the creation back', async () => {
    state.refused = { fieldId: 12, reason: 'link' }
    const reply = (await post()) as { data: { result: { error: Record<string, string[]> } }; init: { status: number } }
    expect(reply.init.status).toBe(400)
    expect(Object.keys(reply.data.result.error)).toEqual(['field-12'])
    expect(reply.data.result.error['field-12'][0]).toContain('https://')
    expect(state.outcome).toBe('rolled back')
  })

  // Any kind's event takes the hours or last day the form gives it (D74, user 2026-12-02).
  it('hands the hours and the last day to the creation, unset ones aside', async () => {
    await respond(() =>
      action({
        request: formRequest('http://localhost/programs/new', {
          mode: 'single',
          templateId: '3',
          day: '2099-03-04',
          startTime: '18:00',
          endTime: '19:30',
          lastDay: '',
        }),
        context: routeContext([Permission.CanManagePrograms]),
        params: {},
      } as never),
    )
    expect(state.created).toEqual([
      { templateId: 3, day: '2099-03-04', startTime: '18:00', endTime: '19:30', lastDay: undefined },
    ])
  })

  it.each(['startTime', 'endTime', 'lastDay'])('answers 400 under %s when the creation refuses it', async field => {
    state.failsOn = new ValidationError(field, 'refusé')
    const reply = (await post()) as { data: { result: { error: Record<string, string[]> } }; init: { status: number } }
    expect(reply.init.status).toBe(400)
    expect(reply.data.result.error[field]).toEqual(['refusé'])
    expect(state.outcome).toBe('rolled back')
  })

  // D59: a kind filling a schedule in the event form opens that form, where its duties are given next.
  it('goes to « Modifier la réunion » when its kind fills a schedule there', async () => {
    state.fillsInForm = true
    const response = await respond(post)
    expect(response.headers.get('Location')).toBe('/programs/events/50/edit')
    // Asked of the kind chosen, in the caller's congregation.
    expect(state.asked).toEqual([[{}, 3, 1]])
  })
})
