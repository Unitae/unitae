import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { KindModes } from '~/features/territories/server/zone-membership.server'
import { EAST, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import type { TerritorySettingsUpdate } from './territory-settings.server'

const baseMap = vi.hoisted(() => ({ present: true }))
vi.mock('~/shared/infra/map-tiles.server', () => ({ getMapTiles: () => (baseMap.present ? {} : null) }))

const { lockKindsMadeByZone } = await import('~/features/territories/index.server')
const { NoBaseMapError, updateTerritorySettings } = await import('./territory-settings.server')

const { Classical, Phone, Commerces } = TerritoryKindKey
const ACTOR = 7
const PAGE: TerritorySettingsUpdate = {
  zips: [],
  banoUrl: '',
  prospectionValidity: 24,
  phoneActive: false,
  mapTabActive: false,
  zoneListActive: true,
  zoneCardListActive: false,
  pmrActive: false,
  durations: { default: 120, commerce: 120, phone: 14 },
  kindRoles: { Classical: [], Univ: [], Commerces: [], Phone: [], Hotel: [] },
  kindModes: {},
}

let own: Awaited<ReturnType<typeof zoneFixture>>

const saveModes = (kindModes: KindModes, rest: Partial<TerritorySettingsUpdate> = {}) =>
  withScope(own.congregationId, tx =>
    updateTerritorySettings(tx, own.congregationId, ACTOR, { ...PAGE, ...rest, kindModes }),
  )
const modeOf = async (key: TerritoryKindKey) =>
  (await withScope(own.congregationId, tx => tx.territoryKind.findFirstOrThrow({ where: { key } }))).mode

beforeAll(async () => {
  own = await zoneFixture('settings')
})
beforeEach(async () => {
  baseMap.present = true
  await own.clear()
})
afterAll(() => own?.remove())

describe('making a type of territory by zone', () => {
  beforeEach(() => own.setMode(Classical, 'Entrance'))

  it('leaves every list alone until a zone is drawn', async () => {
    const territory = await own.territoryOf()
    const entrance = await own.entranceAt(50, 50, { territoryIds: [territory.id] })

    await saveModes({ [Classical]: 'Zone' })

    expect(await modeOf(Classical)).toBe('Zone')
    expect(await own.entrancesOf(territory.id)).toEqual([entrance])
  })

  it('gives the zones drawn before their entrances back, and takes out what was added by hand', async () => {
    await own.setMode(Classical, 'Zone')
    const [west, undrawn] = [await own.territoryOf(), await own.territoryOf()]
    await own.save(west.id, WEST)
    await saveModes({ [Classical]: 'Entrance' })
    const inside = await own.entranceAt(50, 50, { territoryIds: [undrawn.id] })
    await own.entranceAt(500, 50, { territoryIds: [west.id] })
    const elsewhere = await own.entranceAt(900, 50, { territoryIds: [undrawn.id] })

    await saveModes({ [Classical]: 'Zone' })

    expect(await own.entrancesOf(west.id)).toEqual([inside])
    expect(await own.entrancesOf(undrawn.id)).toEqual([elsewhere])
  })

  it('only moves the entrances of the type switched', async () => {
    const shops = await own.territoryOf(Commerces)
    await own.save(shops.id, WEST)
    // Outside the zone, as nothing but a direct write leaves it: a pass over shops would take it out.
    const stray = await own.entranceAt(500, 50, { kind: EntranceKind.Commerce, territoryIds: [shops.id] })
    await own.setMode(Classical, 'Zone')
    const homes = await own.territoryOf()
    await own.save(homes.id, EAST)
    await own.setMode(Classical, 'Entrance')

    await saveModes({ [Classical]: 'Zone' })

    expect(await own.entrancesOf(shops.id)).toEqual([stray])
  })

  it('places the entrances by the telephone setting saved with it', async () => {
    await own.setMode(Classical, 'Zone')
    const west = await own.territoryOf()
    await own.save(west.id, WEST)
    await saveModes({ [Classical]: 'Entrance' })
    const coded = await own.entranceAt(50, 50, { access: TerritoryAccess.Code, isOpenEarly: false })

    await saveModes({ [Classical]: 'Zone' }, { phoneActive: true })
    expect(await own.entrancesOf(west.id)).toEqual([])

    await saveModes({}, { phoneActive: false })
    expect(await own.entrancesOf(west.id)).toEqual([coded])
  })

  it('is refused without a base map, and saves nothing', async () => {
    baseMap.present = false

    await expect(saveModes({ [Classical]: 'Zone' })).rejects.toThrow(NoBaseMapError)

    expect(await modeOf(Classical)).toBe('Entrance')
    expect(await withScope(own.congregationId, tx => tx.setting.count())).toBe(0)
  })
})

describe('making a type of territory by entrance again', () => {
  it('keeps the entrances and the zone of each territory', async () => {
    const west = await own.territoryOf()
    await own.save(west.id, WEST)
    const entrance = await own.entranceAt(50, 50)
    await own.save(west.id, WEST)

    await saveModes({ [Classical]: 'Entrance' })

    expect(await modeOf(Classical)).toBe('Entrance')
    expect(await own.entrancesOf(west.id)).toEqual([entrance])
    expect(await own.storedZone(west.id)).toEqual([...WEST, WEST[0]])
  })

  it('works without a base map', async () => {
    baseMap.present = false
    await saveModes({ [Classical]: 'Entrance' })
    expect(await modeOf(Classical)).toBe('Entrance')
  })
})

it('leaves a type the page says nothing of as it is, and lets the page be saved without a base map', async () => {
  baseMap.present = false
  await saveModes({ [Commerces]: 'Zone' })
  expect([await modeOf(Classical), await modeOf(Commerces)]).toEqual(['Zone', 'Zone'])
})

describe('while someone else is writing', () => {
  it('a change of mode waits for the building being saved', async () => {
    await Promise.all(Object.values(TerritoryKindKey).map(key => own.setMode(key, 'Entrance')))
    let saved: Promise<unknown> = Promise.resolve()

    await withScope(own.congregationId, async tx => {
      // No type is by zone: a building save holds the modes and nothing else.
      expect(await lockKindsMadeByZone(tx, own.congregationId)).toEqual([])
      saved = saveModes({ [Phone]: 'Zone' })
      await own.someoneWaits()
    })
    await saved

    expect(await modeOf(Phone)).toBe('Zone')
  })

  it('a building being saved waits for the change of mode, then follows it', async () => {
    await Promise.all(Object.values(TerritoryKindKey).map(key => own.setMode(key, 'Entrance')))
    let kinds: Promise<unknown> = Promise.resolve()

    await withScope(own.congregationId, async tx => {
      await updateTerritorySettings(tx, own.congregationId, ACTOR, { ...PAGE, kindModes: { [Phone]: 'Zone' } })
      kinds = withScope(own.congregationId, other => lockKindsMadeByZone(other, own.congregationId))
      await own.someoneWaits()
    })

    expect(await kinds).toEqual([Phone])
  })

  it('a save that changes no mode waits for nobody when no type is by zone', async () => {
    await Promise.all(Object.values(TerritoryKindKey).map(key => own.setMode(key, 'Entrance')))

    await withScope(own.congregationId, async tx => {
      await lockKindsMadeByZone(tx, own.congregationId)
      await saveModes({ [Classical]: 'Entrance' })
    })

    expect(await modeOf(Classical)).toBe('Entrance')
  })
})

it('follows the zones of several types switched at once', async () => {
  const [homes, phones] = [await own.territoryOf(Classical), await own.territoryOf(Phone)]
  await own.save(homes.id, WEST)
  await own.save(phones.id, EAST)
  await saveModes({ [Classical]: 'Entrance', [Phone]: 'Entrance' })
  const [west, east] = [await own.entranceAt(50, 50), await own.entranceAt(150, 50, { phones: 3 })]

  await saveModes({ [Classical]: 'Zone', [Phone]: 'Zone' })

  expect(await own.entrancesOf(homes.id)).toEqual([west])
  expect(await own.entrancesOf(phones.id)).toEqual([east])
})
