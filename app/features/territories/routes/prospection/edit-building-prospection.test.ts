import { beforeEach, describe, expect, it, vi } from 'vitest'

const scopes = vi.hoisted(() => [] as unknown[])
vi.mock('~/shared/auth/route-context.server', () => ({
  permissionsContext: Symbol('permissions'),
  currentAccountContext: Symbol('account'),
  requirePermission: () => undefined,
  withScopeFromContext: (_: unknown, run: (db: unknown, id: number) => unknown, options?: object) => {
    scopes.push(options)
    return run({}, 10)
  },
}))
const saveBuildingProspection = vi.hoisted(() => vi.fn())
vi.mock('~/features/territories/server/save-building-prospection.server', () => ({ saveBuildingProspection }))
vi.mock('~/features/territories/server/get-building-details.server', () => ({
  getBuildingDetails: async () => ({ id: 7 }),
}))

const m = await import('~/i18n/paraglide/messages')
const { SURVEYED_KIND_GONE } = await import('~/features/territories/server/set-building-prospection-data.server')
const { TERRITORY_SAVE_LOCK_TIMEOUT_MS } = await import('~/shared/constants/limits')
const { ConflictError, LockTimeoutError } = await import('~/shared/errors/app-error.server')
const { action } = await import('./edit-building-prospection')

const context = { get: () => ({ id: 1, has: () => false }) }
const post = () =>
  action({
    request: new Request('http://localhost/x', { method: 'POST', body: new URLSearchParams({ homes: '3' }) }),
    context,
    params: { buildingId: '7' },
  } as never) as Promise<{ data: unknown; init: ResponseInit }>

beforeEach(() => {
  scopes.length = 0
  saveBuildingProspection.mockReset()
})

describe('a survey that can’t be saved', () => {
  it.each([
    ['an import is running', () => new LockTimeoutError(), () => m.territory_save_busy()],
    ['an entrance’s type is gone', () => new ConflictError(SURVEYED_KIND_GONE), () => m.prospection_entrance_gone()],
  ])('says why and keeps what was typed when %s', async (_, error, message) => {
    saveBuildingProspection.mockRejectedValue(error())

    const answer = await post()

    expect(answer.init.status).toBe(409)
    expect(answer.data).toEqual({ refusal: { message: message() } })
    expect(scopes).toEqual([{ lockTimeoutMs: TERRITORY_SAVE_LOCK_TIMEOUT_MS }])
  })
})
