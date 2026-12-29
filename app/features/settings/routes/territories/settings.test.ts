import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'

const stored = vi.hoisted(() => ({ settings: {} as Record<string, string> }))

vi.mock('~/shared/auth/route-context.server', () => {
  const currentAccountContext = Symbol('account')
  const permissionsContext = Symbol('permissions')
  return {
    currentAccountContext,
    permissionsContext,
    withScopeFromContext: (_context: unknown, run: (db: unknown, congregationId: number) => unknown) => run({}, 42),
  }
})
vi.mock('~/features/settings/server/load-territory-settings.server', () => ({
  loadTerritorySettings: async () => stored.settings,
}))
vi.mock('~/features/settings/server/territory-settings.server', () => ({
  updateTerritorySettings: vi.fn(),
  NoBaseMapError: class extends Error {},
}))
vi.mock('~/features/territories/index.server', () => ({
  banoUrlWriteError: () => null,
  getAllowedZips: async () => [],
  getMapArea: async () => null,
  listTerritoryKindsWithRoles: async () => [],
  parseZips: () => [],
  serializeZips: () => '',
}))
vi.mock('~/shared/domain/roles.server', () => ({ listRoles: async () => [] }))
vi.mock('~/shared/domain/settings.server', () => ({ getSetting: async () => null }))
vi.mock('~/shared/infra/map-tiles.server', () => ({ getMapTiles: () => null }))
vi.mock('../_toast.server', () => ({ redirectWithToast: () => new Response() }))

const { LockTimeoutError } = await import('~/shared/errors/app-error.server')
const m = await import('~/i18n/paraglide/messages')
const { permissionsContext } = await import('~/shared/auth/route-context.server')
const { NoBaseMapError, updateTerritorySettings } = await import('~/features/settings/server/territory-settings.server')
const { action, loader } = await import('./settings')

const context = {
  get: (key: unknown) =>
    key === permissionsContext ? new Set([Permission.CanConfigureTerritorySettings]) : { id: 1, congregationId: 42 },
}
const load = async () => (await loader({ context } as never)) as Awaited<ReturnType<typeof loader>>
const DURATIONS = {
  'prospection-validity': '24',
  'attribution-default-duration': '120',
  'attribution-phone-duration': '14',
  'attribution-commerce-duration': '120',
}

beforeEach(() => {
  vi.clearAllMocks()
  stored.settings = {}
})

describe('the switches for territories made by zone', () => {
  it('starts with the list on the holder’s page and without one on the printed card', async () => {
    expect(await load()).toMatchObject({ zoneListActivated: true, zoneCardListActivated: false })
  })

  it('shows what was saved', async () => {
    stored.settings = {
      [TerritorySettingKey.ZoneListActive]: 'false',
      [TerritorySettingKey.ZoneCardListActive]: 'true',
    }

    expect(await load()).toMatchObject({ zoneListActivated: false, zoneCardListActivated: true })
  })

  it.each([
    ['zone-list-active', { zoneListActive: true, zoneCardListActive: false }],
    ['zone-card-list-active', { zoneListActive: false, zoneCardListActive: true }],
  ])('saves %s on its own', async (field, expected) => {
    const body = new URLSearchParams({ ...DURATIONS, [field]: 'on' })
    await action({ context, request: new Request('http://test/', { method: 'POST', body }) } as never)

    expect(vi.mocked(updateTerritorySettings).mock.calls[0][3]).toMatchObject(expected)
  })
})

describe('a save that is refused, and how each type is made', () => {
  const post = (fields: Record<string, string>) => {
    const body = new URLSearchParams({ ...DURATIONS, ...fields })
    return action({ context, request: new Request('http://test/', { method: 'POST', body }) } as never)
  }

  it('passes on what the page sends, and nothing for a type it says nothing of', async () => {
    await post({ 'kind-mode-Classical': 'Zone', 'kind-mode-Hotel': 'Entrance' })

    expect(vi.mocked(updateTerritorySettings).mock.calls[0][3].kindModes).toEqual({
      Classical: 'Zone',
      Hotel: 'Entrance',
    })
  })

  it('answers on the page when there is no base map to draw on', async () => {
    vi.mocked(updateTerritorySettings).mockRejectedValueOnce(new NoBaseMapError())

    const answer = await post({ 'kind-mode-Classical': 'Zone' })

    expect(answer).toMatchObject({
      init: { status: 409 },
      data: { error: { '': [m.settings_territories_kind_mode_no_map()] } },
    })
  })

  it('says on the page that an import is under way, rather than losing what was entered', async () => {
    vi.mocked(updateTerritorySettings).mockRejectedValueOnce(new LockTimeoutError())

    expect(await post({})).toMatchObject({
      init: { status: 409 },
      data: { error: { '': [m.territory_save_busy()] } },
    })
  })
})
