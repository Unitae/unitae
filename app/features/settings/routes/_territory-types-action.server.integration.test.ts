import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TERRITORY_SAVE_LOCK_TIMEOUT_MS } from '~/shared/constants/limits'
import { LockTimeoutError } from '~/shared/errors/app-error.server'
import { Permission } from '~/shared/types/permission'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { HOSTEL, MARKET } from '~/tests/helpers/territory-kinds'
import { withScope, zoneFixture } from '~/tests/helpers/zone-fixture'

const world = vi.hoisted(() => ({
  congregationId: 0,
  permissions: new Set<string>(),
  hasMap: true,
  /** What the next save meets instead of the database. */
  failure: null as Error | null,
  options: undefined as unknown,
}))

vi.mock('~/shared/auth/route-context.server', () => {
  const currentAccountContext = Symbol('account')
  const permissionsContext = Symbol('permissions')
  return {
    currentAccountContext,
    permissionsContext,
    withScopeFromContext: async (
      _: unknown,
      run: (db: unknown, congregationId: number) => Promise<unknown>,
      options?: object,
    ) => {
      world.options = options
      if (world.failure != null) throw world.failure
      const { withScope: scoped } = await import('~/tests/helpers/zone-fixture')
      return scoped(world.congregationId, tx => run(tx, world.congregationId))
    },
  }
})
vi.mock('~/shared/infra/map-tiles.server', () => ({ getMapTiles: () => (world.hasMap ? {} : null) }))
vi.mock('./_toast.server', () => ({ okWithToast: (_: Request, toast: string) => ({ data: { ok: true, toast } }) }))

const { permissionsContext } = await import('~/shared/auth/route-context.server')
const m = await import('~/i18n/paraglide/messages')
const { action, loader } = await import('./territory-types')

let own: Awaited<ReturnType<typeof zoneFixture>>
beforeAll(async () => {
  own = await zoneFixture('types-page')
  world.congregationId = own.congregationId
})
beforeEach(async () => {
  await own.clear()
  world.permissions = new Set([Permission.CanConfigureTerritorySettings])
  world.hasMap = true
  world.failure = null
})
afterAll(() => own?.remove())

const context = {
  get: (key: unknown) => (key === permissionsContext ? world.permissions : { id: 1, congregationId: 1 }),
}
const post = async (fields: Record<string, string>) => {
  const request = new Request('http://test/', { method: 'POST', body: new URLSearchParams(fields) })
  return (await action({ context, request } as never)) as unknown as { data: { ok: boolean; errors?: object } }
}
const load = async () => loader({ context } as never)
const typeOf = async (key: string) => (await load()).types.find(type => type.key === key)

const HOSTEL_FORM = {
  intent: 'update',
  key: HOSTEL.key,
  name: HOSTEL.name,
  letter: HOSTEL.letter,
  mode: 'Zone',
  survey: 'on',
  'entrance-name': HOSTEL.entranceName,
  duration: '45',
}

it('lists the built-in types first, then the congregation’s', async () => {
  const { types } = await load()
  expect(types.map(({ letter }) => letter)).toEqual(['D', 'P', 'C', 'F', 'M'])
  expect(types.at(-1)).toMatchObject({ name: MARKET.name, days: 30, entrance: '', isBuiltIn: false })
})

it('is closed to whoever can’t configure territories, for reading and writing', async () => {
  world.permissions = new Set()
  await expect(load()).rejects.toMatchObject({ status: 302 })
  await expect(post({ intent: 'remove', key: HOSTEL.key })).rejects.toMatchObject({ status: 302 })
  world.permissions = new Set([Permission.CanConfigureTerritorySettings])
  expect(await typeOf(HOSTEL.key)).toBeDefined()
})

it('creates a type, changes it, then removes it', async () => {
  const fields = { mode: 'Entrance', duration: '60', letter: 'g', 'entrance-name': 'Gare' }
  expect(await post({ intent: 'create', name: 'Gares', ...fields })).toMatchObject({ data: { ok: true } })
  const created = (await load()).types.find(({ name }) => name === 'Gares')
  expect(created).toMatchObject({ letter: 'G', days: 60, isSurveyed: true, isBuiltIn: false })
  const key = created?.key ?? ''

  await post({ intent: 'update', key, name: 'Gares et ports', ...fields })
  expect(await typeOf(key)).toMatchObject({ name: 'Gares et ports' })

  await post({ intent: 'remove', key })
  expect(await typeOf(key)).toBeUndefined()
})

describe('what the page could not know is said above the form', () => {
  const said = async (fields: Record<string, string>) => (await post(fields)).data.errors

  it('no base map to draw a zone on', async () => {
    await own.setMode(HOSTEL.key, 'Entrance')
    world.hasMap = false
    expect(await said(HOSTEL_FORM)).toEqual({ '': [m.settings_territories_kind_mode_no_map()] })
  })

  it('an import under way, which is not waited for', async () => {
    world.failure = new LockTimeoutError()
    expect(await said(HOSTEL_FORM)).toEqual({ '': [m.territory_save_busy()] })
    expect(world.options).toMatchObject({ lockTimeoutMs: TERRITORY_SAVE_LOCK_TIMEOUT_MS })
  })

  it('a type removed meanwhile', async () => {
    expect(await said({ ...HOSTEL_FORM, key: 'removed' })).toEqual({ '': [m.settings_territory_types_gone()] })
  })

  it('a first territory, or a first entrance, saved meanwhile', async () => {
    const changed = { '': [m.settings_territory_types_changed()] }
    await own.territoryOf(HOSTEL.key)
    expect(await said({ ...HOSTEL_FORM, letter: 'Q' })).toEqual(changed)
    await own.entranceAt(50, 50, { own: HOSTEL.key })
    expect(await said({ ...HOSTEL_FORM, survey: '' })).toEqual(changed)
  })
})

describe('what is refused is said on the field', () => {
  it('a name or a letter another type has', async () => {
    const named = await post({ ...HOSTEL_FORM, name: 'marches' })
    expect(named.data).toEqual({
      ok: false,
      errors: { name: [m.settings_territory_types_name_taken({ name: MARKET.name })] },
    })
    const lettered = await post({ ...HOSTEL_FORM, letter: 'M' })
    const taken = { letter: 'M', name: MARKET.name, suggestion: 'MO' }
    expect(lettered.data.errors).toEqual({ letter: [m.settings_territory_types_letter_taken(taken)] })
  })

  it('a field left empty, without writing anything', async () => {
    const { data } = await post({ ...HOSTEL_FORM, name: '' })
    expect(data.errors).toMatchObject({ name: [m.settings_territory_types_name_required()] })
    expect(await typeOf(HOSTEL.key)).toMatchObject({ name: HOSTEL.name })
  })

  it('removing a type a campaign that isn’t over is only about', async () => {
    const territory = await own.territoryOf(HOSTEL.key)
    const { id } = await withScope(own.congregationId, tx =>
      tx.campaign.create({
        data: {
          name: 'Invitation',
          startDate: new Date('2027-03-01'),
          endDate: new Date('2027-03-31'),
          congregationId: own.congregationId,
          scope: { create: { territoryId: territory.id } },
        },
      }),
    )
    const { data } = await post({ intent: 'remove', key: HOSTEL.key })
    expect(data.errors).toEqual({ '': [m.settings_territory_types_remove_campaign({ campaign: 'Invitation' })] })
    await withScope(own.congregationId, tx => tx.campaign.delete({ where: { id } }))
  })
})

it('a built-in type keeps its name and letter whatever is posted, and only Phone has a switch', async () => {
  const rules = { intent: 'update', mode: 'Zone', duration: '20', name: 'Autre', letter: 'Z' }
  await post({ ...rules, key: 'Classical', 'phone-active': 'on' })
  expect(await typeOf('Classical')).toMatchObject({ letter: 'D', days: 20 })
  expect((await load()).phoneActive).toBe(false)

  await post({ ...rules, key: 'Phone', 'phone-active': 'on' })
  expect((await load()).phoneActive).toBe(true)
  const saved = await withScope(own.congregationId, tx =>
    tx.setting.findFirst({ where: { key: TerritorySettingKey.TerritoryTypePhoneActive } }),
  )
  expect(saved?.value).toBe('true')
})
