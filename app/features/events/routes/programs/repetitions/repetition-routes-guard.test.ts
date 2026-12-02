import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// The repetition form's routes (spec D54, D56; plan 7d-2d): « Gérer » or a kind's own responsible opens them; anyone
// else goes back, and a post naming a kind or a repetition the caller may not change writes nothing.

const currentAccountContext = Symbol('currentAccountContext')
const permissionsContext = Symbol('permissionsContext')
const congregationContext = Symbol('congregationContext')

vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext,
  permissionsContext,
  congregationContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) => fn({}, 1),
}))
vi.mock('~/shared/infra/logger.server', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  return { default: logger, createLogger: () => logger }
})
vi.mock('~/features/authentication/index.server', () => ({
  getSession: () => Promise.resolve({ flash: vi.fn() }),
  commitSession: () => Promise.resolve(''),
}))

// The kinds the caller answers for.
const own = vi.hoisted(() => ({ ids: [] as number[] }))
const written = vi.hoisted(() => ({ created: 0, updated: 0 }))
vi.mock('~/features/events/server/schedule-rights.server', () => ({
  responsibleKindIds: () => Promise.resolve(own.ids),
  canChangeEventsOfKind: (_db: unknown, can: (p: string) => boolean, _user: number, kindId: number) =>
    Promise.resolve(can('can-manage-programs') || own.ids.includes(kindId)),
}))
vi.mock('~/features/events/server/events-auth.server', () => ({
  canManageAnyProgram: (_db: unknown, can: (p: string) => boolean) =>
    Promise.resolve(can('can-manage-programs') || own.ids.length > 0),
  listApplicableTemplates: () => Promise.resolve(own.ids.map(id => ({ id, name: `Type ${id}` }))),
}))
vi.mock('~/features/events/server/repetition-form.queries', () => ({
  repetitionFormData: (_db: unknown, target: { kindId: number | null; ruleId: number | null }) =>
    Promise.resolve({
      kind: {
        id: target.kindId ?? 9,
        name: 'Type',
        wholeDays: false,
        durationDays: 1,
        startTime: '09:30',
        endTime: '11:00',
        weekDay: 3,
      },
      fields: [],
      duties: [],
      people: [],
      rule:
        target.ruleId == null
          ? null
          : {
              id: target.ruleId,
              weekDay: 3,
              startTime: '09:30',
              endTime: '11:00',
              validFrom: '2026-12-09',
              validUntil: null,
              name: null,
              answers: [],
              assignees: {},
            },
    }),
}))
vi.mock('~/features/events/server/repetition-writes.server', () => ({
  createRepetition: () => {
    written.created += 1
    return Promise.resolve({ id: 1 })
  },
  updateRepetitionValues: () => {
    written.updated += 1
    return Promise.resolve({ id: 1 })
  },
}))

function contextWith(permissions: string[]) {
  return {
    get: (key: symbol) => {
      if (key === permissionsContext) return new Set(permissions)
      if (key === congregationContext) return { timezone: 'Europe/Paris' }
      return { id: 1, congregationId: 1 }
    },
  }
}

const creation = await import('./new')
const editing = await import('./edit')

const post = (entries: Record<string, string>) => {
  const body = new FormData()
  for (const [key, value] of Object.entries(entries)) body.set(key, value)
  return new Request('http://localhost/programs/repetitions/new', { method: 'POST', body })
}
const rhythm = { weekDay: '3', startTime: '09:30', endTime: '11:00', validFrom: '2026-12-09' }
const location = (thrown: unknown) => (thrown instanceof Response ? thrown.headers.get('Location') : null)

beforeEach(() => {
  own.ids = []
  written.created = 0
  written.updated = 0
})

describe('« Nouvelle récurrence »', () => {
  it('turns away someone who changes no kind', async () => {
    const refused = await creation
      .loader({
        request: new Request('http://localhost/programs/repetitions/new'),
        context: contextWith([]),
        params: {},
      } as never)
      .catch(error => error)
    expect(location(refused)).toBe('/')
  })

  it('creates a repetition of a kind its responsible changes, and none of another kind', async () => {
    own.ids = [9]
    const done = await creation.action({
      request: post({ kindId: '9', ...rhythm }),
      context: contextWith([]),
      params: {},
    } as never)
    expect(location(done)).toBe('/programs/repetitions?repetition=1')
    const refused = await creation
      .action({ request: post({ kindId: '7', ...rhythm }), context: contextWith([]), params: {} } as never)
      .catch(error => error)
    expect(location(refused)).toBe('/programs/repetitions')
    expect(written.created).toBe(1)
  })
})

describe('« Modifier » a repetition', () => {
  it('changes a repetition of a kind « Gérer » or its responsible changes, and sends anyone else back', async () => {
    const asManager = await editing.action({
      request: post({ name: 'Visio' }),
      context: contextWith([Permission.CanManagePrograms]),
      params: { ruleId: '4' },
    } as never)
    expect(location(asManager)).toBe('/programs/repetitions?repetition=4')
    const refused = await editing
      .action({ request: post({ name: 'Visio' }), context: contextWith([]), params: { ruleId: '4' } } as never)
      .catch(error => error)
    expect(location(refused)).toBe('/programs/repetitions')
    expect(written.updated).toBe(1)
  })
})
