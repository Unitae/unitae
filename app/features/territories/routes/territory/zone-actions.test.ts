import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { ZONE_UNCHANGED } from '~/features/territories/model/zone-drawing'

// What the edit and new pages hand to the services: a zone only when the zone editor posted one.

const contexts = vi.hoisted(() => ({
  permissionsContext: Symbol('permissions'),
  congregationContext: Symbol('congregation'),
  currentAccountContext: Symbol('account'),
}))
/** The options of each transaction opened. */
const scopes = vi.hoisted(() => [] as unknown[])
vi.mock('~/shared/auth/route-context.server', () => ({
  ...contexts,
  requirePermission: () => undefined,
  layoutGate: () => () => undefined,
  withScopeFromContext: (
    _context: unknown,
    run: (db: unknown, congregationId: number) => unknown,
    options?: object,
  ) => {
    scopes.push(options)
    return run({}, 10)
  },
}))
vi.mock('~/shared/domain/limits.server', () => ({
  LimitService: class {
    errorIfWouldGoOverLimit = async () => undefined
  },
}))
const updateTerritory = vi.hoisted(() => vi.fn())
const createTerritory = vi.hoisted(() => vi.fn())
const computeNextTerritoryNumber = vi.hoisted(() => vi.fn())
vi.mock('~/features/territories/server/update-territory.server', () => ({ updateTerritory }))
vi.mock('~/features/territories/server/create-territory.server', () => ({ createTerritory }))

vi.mock('~/features/territories/server/compute-next-territory-number.server', () => ({ computeNextTerritoryNumber }))

const { ZoneOverlapError } = await import('~/features/territories/server/territory-zone.server')
const { TERRITORY_SAVE_LOCK_TIMEOUT_MS } = await import('~/shared/constants/limits')
const { ConflictError, LockTimeoutError, NotFoundError } = await import('~/shared/errors/app-error.server')
const m = await import('~/i18n/paraglide/messages')
const edit = await import('./edit')
const create = await import('./new')
const batch = await import('../split-tool/batch')

const ZONE = [
  { lat: 45, lng: 4 },
  { lat: 45, lng: 4.1 },
  { lat: 45.1, lng: 4.1 },
]
const context = { get: () => ({ id: 1, congregationId: 10 }) }
const request = (zone?: string) => {
  const form = new FormData()
  form.set('number', 'T07')
  form.set('type', TerritoryKindKey.Classical)
  if (zone != null) form.set('zone', zone)
  return new Request('http://localhost/x', { method: 'POST', body: form })
}

const pages = [
  {
    page: 'edit',
    service: updateTerritory,
    post: (zone?: string) => edit.action({ request: request(zone), context, params: { territoryId: '7' } } as never),
    given: () => updateTerritory.mock.lastCall?.[4],
  },
  {
    page: 'new',
    service: createTerritory,
    post: (zone?: string) => create.action({ request: request(zone), context, params: {} } as never),
    given: () => createTerritory.mock.lastCall?.[1],
  },
]

beforeEach(() => {
  scopes.length = 0
  updateTerritory.mockReset().mockResolvedValue({ id: 7, number: 'T07' })
  createTerritory.mockReset().mockResolvedValue({ id: 7, number: 'T07' })
})

describe.each(pages)('the $page page', ({ service, post, given }) => {
  it('sends the entrances when no zone is posted', async () => {
    await post()
    expect(given()).toHaveProperty('entranceIds')
    expect(given()).not.toHaveProperty('zone')
  })

  it('says the zone did not change, rather than sending a list', async () => {
    await post(ZONE_UNCHANGED)
    expect(given()).toMatchObject({ zone: null })
    expect(given()).not.toHaveProperty('entranceIds')
  })

  it('sends the zone drawn', async () => {
    await post(JSON.stringify(ZONE))
    expect(given()).toMatchObject({ zone: ZONE })
  })

  it('answers an overlap as data, and asks for the neighbours again', async () => {
    service.mockRejectedValue(new ZoneOverlapError([{ id: 9, number: 'T09' }]))
    const answer = (await post(JSON.stringify(ZONE))) as { data: unknown; init: ResponseInit }
    expect(answer.init.status).toBe(409)
    expect(answer.data).toMatchObject({ overlap: true, formError: expect.stringContaining('T09') })
  })
})

describe.each([
  ...pages,
  {
    page: 'create in bulk',
    service: createTerritory,
    post: () => batch.action({ request: request(), context, params: {} } as never),
  },
])('the $page page, while an import runs', ({ service, post }) => {
  it('does not wait for it, and says why nothing was saved while keeping the work on the page', async () => {
    service.mockRejectedValue(new LockTimeoutError())

    const answer = (await post()) as { data: unknown; init: ResponseInit }

    expect(scopes[0]).toEqual({ lockTimeoutMs: TERRITORY_SAVE_LOCK_TIMEOUT_MS })
    expect(answer.init.status).toBe(409)
    expect(answer.data).toEqual({ formError: m.territory_save_busy() })
  })
})

describe('when the type was removed while the page was open', () => {
  const post = {
    new: () => create.action({ request: request(), context, params: {} } as never),
    'create in bulk': () => batch.action({ request: request(), context, params: {} } as never),
  }

  it.each(['new', 'create in bulk'] as const)('the %s page says so, and keeps the work', async page => {
    createTerritory.mockRejectedValue(new NotFoundError('TerritoryKind'))
    const answer = (await post[page]()) as { data: unknown; init: ResponseInit }
    expect(answer.init.status).toBe(409)
    expect(answer.data).toEqual({ formError: m.settings_territory_types_gone() })
  })

  it('create in bulk still answers a number already taken', async () => {
    createTerritory.mockRejectedValue(new ConflictError('territory_number_taken'))
    computeNextTerritoryNumber.mockRejectedValue(new NotFoundError('TerritoryKind'))
    const answer = (await post['create in bulk']()) as { data: unknown; init: ResponseInit }
    expect(answer.init.status).toBe(409)
    expect(answer.data).toEqual({ numberError: m.territory_editor_number_taken({ number: 'T07' }) })
  })
})
