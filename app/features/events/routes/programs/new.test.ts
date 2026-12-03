import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// « Créer un nouvel évènement » (D74): who may create which kind, and what each refusal answers. An event's answers to its
// kind's questions are saved in the transaction that creates it (D15, D60): a refused answer rolls the creation back and
// names its question. The scope is a fake transaction that commits only when its work returns.

const state = vi.hoisted(() => ({
  refused: null as { fieldId: number; reason: string } | null,
  outcome: '' as '' | 'committed' | 'rolled back',
  saved: [] as { keepGiven?: boolean }[],
  fillsInForm: false,
  asked: [] as unknown[][],
  created: [] as unknown[],
  failsOn: null as Error | null,
  responsibleFor: [] as number[],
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
vi.mock('~/features/events/server/schedule-rights.server', () => ({
  responsibleKindIds: () => Promise.resolve(state.responsibleFor),
}))
vi.mock('~/features/events/server/programme-creation.queries', () => ({
  getProgrammeCreationData: () => Promise.resolve({ templates: [], people: [] }),
}))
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
const { action, loader } = await import('./new')
const { ProgrammeExistsError } = await import('~/features/events/server/programme-creation.server')
const { NotFoundError, ValidationError } = await import('~/shared/errors/app-error.server')

interface Refusal {
  data: { result: { error: Record<string, string[]> }; existingId?: number }
  init: { status: number }
}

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
  state.responsibleFor = []
})

const submit = (fields: Record<string, string>, permissions = [Permission.CanManagePrograms]) =>
  action({
    request: formRequest('http://localhost/programs/new', fields),
    context: routeContext(permissions),
    params: {},
  } as never)

describe('creating a single meeting with its answers', () => {
  it('creates it and goes to its page, a question left blank left out', async () => {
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
  it('hands the hours to the creation, a cleared one as cleared and the last day not sent as unset', async () => {
    await respond(() => submit({ mode: 'single', templateId: '3', day: '2099-03-04', startTime: '18:00', endTime: '' }))
    expect(state.created).toEqual([
      { templateId: 3, day: '2099-03-04', startTime: '18:00', endTime: '', lastDay: undefined },
    ])
  })

  it.each(['startTime', 'endTime', 'lastDay'])('answers 400 under %s when the creation refuses it', async field => {
    state.failsOn = new ValidationError(field, 'refusé')
    const reply = (await post()) as { data: { result: { error: Record<string, string[]> } }; init: { status: number } }
    expect(reply.init.status).toBe(400)
    expect(reply.data.result.error[field]).toEqual(['refusé'])
    expect(state.outcome).toBe('rolled back')
  })

  it('answers 409 under the day, naming the event the kind already has on it, and creates nothing', async () => {
    state.failsOn = new ProgrammeExistsError(77)
    const reply = (await post()) as unknown as Refusal
    expect(reply.init.status).toBe(409)
    expect(reply.data.existingId).toBe(77)
    expect(Object.keys(reply.data.result.error)).toEqual(['day'])
    expect(state.outcome).toBe('rolled back')
  })

  it('answers 400 to the whole form when the kind is gone', async () => {
    state.failsOn = new NotFoundError('EventTemplate', 3)
    const reply = (await post()) as unknown as Refusal
    expect(reply.init.status).toBe(400)
    expect(Object.keys(reply.data.result.error)).toEqual([''])
  })

  // A page opened before the series went away still offers it: its form shows the form's own errors only.
  it('answers 400 to the whole form when an older page posts a series', async () => {
    const reply = (await submit({ mode: 'series', templateId: '3', from: '2099-03-04' })) as unknown as Refusal
    expect(reply.init.status).toBe(400)
    expect(reply.data.result.error['']).toHaveLength(1)
    expect(state.created).toEqual([])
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

describe('who creates what', () => {
  // D54: a kind's own responsible creates its events, no other kind's, and no « Autre évènement ».
  it.each([
    ['another kind', { mode: 'single', templateId: '4', day: '2099-03-04' }],
    [
      '« Autre évènement »',
      { mode: 'freeform', span: 'hours', name: 'Nettoyage', day: '2099-03-04', startTime: '09:00', endTime: '10:00' },
    ],
  ])('sends a kind’s responsible creating %s back to the list, creating nothing', async (_label, fields) => {
    state.responsibleFor = [3]
    const response = await respond(() => submit(fields, []))
    expect(response.headers.get('Location')).toBe('/programs')
    expect(state.created).toEqual([])
    expect(state.outcome).toBe('rolled back')
  })

  it('lets a kind’s responsible create its events', async () => {
    state.responsibleFor = [3]
    const response = await respond(() => submit({ mode: 'single', templateId: '3', day: '2099-03-04' }, []))
    expect(response.headers.get('Location')).toBe('/programs/events/50')
    expect(state.created).toHaveLength(1)
  })
})

// The programmes list's « Créer » on an empty week opens the page on that week's Monday.
describe('the day the page opens on', () => {
  beforeEach(() => {
    // A Wednesday; the fake congregation's zone is Paris.
    vi.useFakeTimers({ now: new Date('2026-12-02T09:00:00Z'), toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const opensOn = async (search: string) =>
    (
      (await loader({
        request: new Request(`http://localhost/programs/new${search}`),
        context: routeContext([Permission.CanManagePrograms]),
        params: {},
      } as never)) as { day: string | null }
    ).day

  it.each([
    ['a coming Monday', '?day=2026-12-07', '2026-12-07'],
    ['the Monday of the week under way, already past: today', '?day=2026-11-30', '2026-12-02'],
    // Only its save refuses it (user, 2026-12-03).
    ['the Monday of a week gone by', '?day=2026-11-23', '2026-11-23'],
    ['no real day', '?day=2026-02-30', null],
    ['no day', '', null],
    ['the older page’s week', '?week=2026-12-07', null],
  ])('%s', async (_label, search, day) => {
    expect(await opensOn(search)).toBe(day)
  })
})
