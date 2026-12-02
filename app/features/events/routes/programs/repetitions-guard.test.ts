import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// « Répétitions » (spec D56): « Gérer » sees every kind's repetitions, a kind's own responsible theirs, and anyone else
// (a schedule's responsible, someone who only reads the programmes) is turned away.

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

// The kinds the caller answers for; canManageAnyProgram reads the same helper.
const own = vi.hoisted(() => ({ ids: [] as number[] }))
vi.mock('~/features/events/server/schedule-rights.server', () => ({
  responsibleKindIds: () => Promise.resolve(own.ids),
}))

// The list names the kinds it was asked for, so the test reads what the page would show.
vi.mock('~/features/events/server/repetitions.queries', () => ({
  listRepetitions: (_db: unknown, options: { kinds: number[] | null; includeEnded: boolean }) =>
    Promise.resolve([{ asked: options.kinds ?? 'every kind', ended: options.includeEnded }]),
  hasEndedRepetitions: () => Promise.resolve(false),
}))

function contextWith(permissions: Permission[]) {
  return {
    get: (key: symbol) => {
      if (key === permissionsContext) return new Set(permissions)
      if (key === congregationContext) return { timezone: 'Europe/Paris' }
      return { id: 1, congregationId: 1 }
    },
  }
}

const { loader } = await import('./repetitions')

async function loadWith(permissions: Permission[], url = 'http://localhost/programs/repetitions') {
  return await loader({ request: new Request(url), context: contextWith(permissions), params: {} } as never)
}

beforeEach(() => {
  own.ids = []
})

describe('/programs/repetitions — who sees which repetitions', () => {
  it('shows every kind to « Gérer », and opens every kind in Réglages to the templates’ managers', async () => {
    const page = await loadWith([Permission.CanManagePrograms, Permission.CanManageProgramTemplates])

    expect(page).toMatchObject({ groups: [{ asked: 'every kind', ended: false }], settingsKinds: 'all' })
  })

  it('shows a kind’s own responsible the repetitions of their kinds only, and opens those in Réglages', async () => {
    own.ids = [7, 9]
    const page = await loadWith([])

    expect(page).toMatchObject({ groups: [{ asked: [7, 9] }], settingsKinds: [7, 9] })
  })

  it('lists the ended repetitions when asked', async () => {
    const page = await loadWith([Permission.CanManagePrograms], 'http://localhost/programs/repetitions?ended=1')

    expect(page).toMatchObject({ groups: [{ ended: true }], showsEnded: true })
  })

  it('turns away someone who only reads the programmes', async () => {
    const response = await loadWith([Permission.CanViewPrograms, Permission.CanPublishPrograms]).catch(error => error)

    expect(response).toBeInstanceOf(Response)
    expect((response as Response).status).toBe(302)
    expect((response as Response).headers.get('Location')).toBe('/')
  })
})
