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
const written = vi.hoisted(() => ({
  created: 0,
  changes: [] as { ruleId: number; input: unknown }[],
  ends: [] as { ruleId: number; lastDay: string | null }[],
  result: null as unknown,
}))
const stored = vi.hoisted(() => ({ validUntil: null as string | null }))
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
        habit: { count: 1, usualDay: 3, latestDay: 3, startTime: '09:30', endTime: '11:00' },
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
              validUntil: stored.validUntil,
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
}))
vi.mock('~/features/events/server/change-repetition.server', () => ({
  changeRepetition: (_db: unknown, ruleId: number, input: unknown) => {
    written.changes.push({ ruleId, input })
    return Promise.resolve(written.result)
  },
}))
vi.mock('~/features/events/server/repetition-events.queries', () => ({
  repetitionComing: () => Promise.resolve({ events: [], taken: [], deleted: [] }),
}))

vi.mock('~/features/events/server/repetition-end.queries', () => ({
  repetitionEnd: (_db: unknown, ruleId: number) =>
    Promise.resolve(ruleId === 404 ? null : { kindId: 9, chain: [], events: [] }),
}))
vi.mock('~/features/events/server/end-repetition.server', () => ({
  endRepetition: (_db: unknown, ruleId: number, lastDay: string | null) => {
    written.ends.push({ ruleId, lastDay })
    return Promise.resolve(written.result)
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
const ending = await import('./end')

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
  written.changes = []
  written.ends = []
  written.result = { id: 4, from: '2099-03-04', moved: 0, left: 0, dropped: 0 }
  stored.validUntil = null
})

describe('« Nouvelle règle de récurrence »', () => {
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
  const change = { ...rhythm, weekDay: '1', from: '2099-03-04', name: 'Visio', movePrepared: 'on' }
  const edit = (entries: Record<string, string>, permissions: string[] = [Permission.CanManagePrograms]) =>
    editing.action({ request: post(entries), context: contextWith(permissions), params: { ruleId: '4' } } as never)

  it('changes it from the date for « Gérer » or its kind’s responsible, and sends anyone else back', async () => {
    expect(location(await edit(change))).toBe('/programs/repetitions?repetition=4')
    expect(written.changes).toEqual([
      {
        ruleId: 4,
        input: {
          name: 'Visio',
          weekDay: 1,
          startTime: '09:30',
          endTime: '11:00',
          from: '2099-03-04',
          movePrepared: true,
          fieldValues: {},
          assignees: {},
        },
      },
    ])
    expect(location(await edit(change, []).catch(error => error))).toBe('/programs/repetitions')
    expect(written.changes).toHaveLength(1)
  })

  // A change to come shows on the row of the repetition in force; one in force at once is a row of its own.
  it('opens the repetition in force afterwards', async () => {
    written.result = { id: 12, from: '2099-03-04', moved: 2, left: 0, dropped: 0 }
    expect(location(await edit(change))).toBe('/programs/repetitions?repetition=4')
    written.result = { id: 12, from: '2000-01-01', moved: 2, left: 0, dropped: 0 }
    expect(location(await edit(change))).toBe('/programs/repetitions?repetition=12')
  })

  it('answers 400 under the date the change refuses, and under a rhythm that is wrong', async () => {
    written.result = { refused: 'from' }
    const late = (await edit(change)) as unknown as { data: { errors: object }; init: { status: number } }
    expect([late.init.status, Object.keys(late.data.errors)]).toEqual([400, ['from']])
    const wrong = (await edit({ ...change, endTime: '09:00' })) as unknown as { data: { errors: object } }
    expect(Object.keys(wrong.data.errors)).toEqual(['endTime'])
    expect(written.changes).toHaveLength(1)
  })

  it('sends back from one that has ended, which no longer changes', async () => {
    stored.validUntil = '2000-01-01'
    const load = editing.loader({
      request: new Request('http://localhost/programs/repetitions/4/edit'),
      context: contextWith([Permission.CanManagePrograms]),
      params: { ruleId: '4' },
    } as never)
    expect(location(await load.catch(error => error))).toBe('/programs/repetitions')
    expect(location(await edit(change).catch(error => error))).toBe('/programs/repetitions')
    expect(written.changes).toEqual([])
  })
})

describe('« Arrêter… » a repetition', () => {
  const stop = (
    entries: Record<string, string>,
    permissions: string[] = [Permission.CanManagePrograms],
    ruleId = '4',
  ) => ending.action({ request: post(entries), context: contextWith(permissions), params: { ruleId } } as never)
  const read = (permissions: string[], ruleId = '4') =>
    ending.loader({
      request: new Request('http://localhost/programs/repetitions/4/end'),
      context: contextWith(permissions),
      params: { ruleId },
    } as never)

  it('stops it for « Gérer » or its kind’s responsible, and sends anyone else back, reading and writing nothing', async () => {
    written.result = { id: 4, done: 'ended', deleted: 2 }
    expect(await stop({ lastDay: '2099-03-04' })).toMatchObject({ data: { ok: true } })
    own.ids = [9]
    expect(await stop({ lastDay: '2099-03-04' }, [])).toMatchObject({ data: { ok: true } })
    expect(await read([])).toMatchObject({ end: { kindId: 9 } })
    own.ids = [7]
    expect(location(await stop({ lastDay: '2099-03-04' }, []).catch(error => error))).toBe('/programs/repetitions')
    expect(location(await read([]).catch((error: unknown) => error))).toBe('/programs/repetitions')
    expect(written.ends).toEqual([
      { ruleId: 4, lastDay: '2099-03-04' },
      { ruleId: 4, lastDay: '2099-03-04' },
    ])
  })

  it('takes « Sans fin », never a blank date for it', async () => {
    written.result = { id: 4, done: 'lengthened', deleted: 0 }
    await stop({ endless: 'on' })
    expect(written.ends).toEqual([{ ruleId: 4, lastDay: null }])
    const blank = (await stop({ lastDay: '' })) as unknown as { data: { error: string }; init: { status: number } }
    expect([blank.init.status, blank.data.error.length > 0]).toEqual([400, true])
    expect(written.ends).toHaveLength(1)
  })

  it('says why it is refused, and sends back from one that is not there', async () => {
    written.result = { refused: 'past' }
    const past = (await stop({ lastDay: '2000-01-01' })) as unknown as { init: { status: number } }
    expect(past.init.status).toBe(400)
    written.result = { refused: 'ended' }
    const ended = (await stop({ lastDay: '2099-03-04' })) as unknown as { init: { status: number } }
    expect(ended.init.status).toBe(409)
    expect(location(await stop({ lastDay: '2099-03-04' }, undefined, '404').catch(error => error))).toBe(
      '/programs/repetitions',
    )
  })
})
