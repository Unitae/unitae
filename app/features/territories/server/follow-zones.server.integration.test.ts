import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { buildingProspectionSchema } from '~/features/territories/schemas/building-prospection.schema'
import { setSetting } from '~/shared/domain/settings.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { at, EAST, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { deactivateBuildings } from './deactivate-buildings.server'
import { deleteBuilding } from './delete-building.server'
import { deleteTerritory } from './delete-territory.server'
import { editBuilding } from './edit-building.server'
import { followPhoneTypeSwitch, followZonesEverywhere } from './follow-zones.server'
import { saveBuildingProspection } from './save-building-prospection.server'
import { toggleBuildingActive } from './toggle-building-active.server'
import { updateBuildingsInEntrance } from './update-buildings-in-entrance.server'

const { Classical, Phone, Commerces } = TerritoryKindKey
const ACTOR = 7
let own: Awaited<ReturnType<typeof zoneFixture>>

type Scoped = Parameters<Parameters<typeof withScope>[1]>[0]
const run = <T>(fn: (tx: Scoped, congregationId: number) => Promise<T>) =>
  withScope(own.congregationId, tx => fn(tx, own.congregationId))

const survey = (buildingId: number, fields: Record<string, unknown>, sharedWith: number[] | null = null) =>
  run((tx, congregationId) =>
    saveBuildingProspection(tx, {
      buildingId,
      congregationId,
      actorId: ACTOR,
      input: buildingProspectionSchema.parse({ 'prospection-date': '2026-06-01', ...fields }),
      sharedWith,
    }),
  )

const INTERCOM = { 'has-residential': 'on', access: String(TerritoryAccess.Intercom) }

async function zoneOf(zone: { lat: number; lng: number }[], type: TerritoryKindKey = Classical) {
  const { id } = await own.territoryOf(type)
  await own.save(id, zone)
  return id
}

beforeAll(async () => {
  own = await zoneFixture('follow')
})
beforeEach(() => own.clear())
afterAll(() => own?.remove())

describe('a surveyed building', () => {
  it('joins the zone it lies in, and leaves it when its survey is taken back', async () => {
    const west = await zoneOf(WEST)
    const entrance = await own.entranceAt(50, 50, { surveyed: false, access: null })
    const [building] = await own.buildingsOf(entrance)

    await survey(building, INTERCOM)
    expect(await own.entrancesOf(west)).toEqual([entrance])

    await survey(building, { ...INTERCOM, 'prospection-date': '' })
    expect(await own.entrancesOf(west)).toEqual([])
  })

  it('leaves one entry on the territory, by the person who surveyed', async () => {
    const west = await zoneOf(WEST)
    const entrance = await own.entranceAt(50, 50, { surveyed: false, access: null })
    const [building] = await own.buildingsOf(entrance)

    await survey(building, INTERCOM)

    expect(await own.lastAudit(west)).toEqual({
      action: 'territory.zone_entrances.changed',
      actorId: ACTOR,
      metadata: { entered: [entrance], left: [] },
    })
  })

  it('places its new shops and gives them the position of the building', async () => {
    const shops = await zoneOf(WEST, Commerces)
    const [building] = await own.buildingsOf(await own.entranceAt(50, 50, { surveyed: false }))

    await survey(building, { shopkinds: ['bakery', 'florist'], 'commerce-notes': ['', ''] })

    const entered = await own.entrancesOf(shops)
    expect(entered).toHaveLength(2)
    const placed = await run(tx => tx.buildingEntrance.findMany({ where: { id: { in: entered } } }))
    const { lat, lng } = at(50, 50)
    for (const shop of placed) {
      expect(shop.latitude).toBeCloseTo(lat, 9)
      expect(shop.longitude).toBeCloseTo(lng, 9)
    }
  })

  it('joins a telephone zone once it has numbers', async () => {
    const phones = await zoneOf(WEST, Phone)
    const entrance = await own.entranceAt(50, 50)
    const [building] = await own.buildingsOf(entrance)

    await survey(building, { ...INTERCOM, phones: '4' })
    expect(await own.entrancesOf(phones)).toEqual([entrance])

    await survey(building, { ...INTERCOM, phones: '' })
    expect(await own.entrancesOf(phones)).toEqual([])
  })

  it('changes nothing for a type made by entrance', async () => {
    await own.setMode(Classical, 'Entrance')
    const listed = await own.territoryOf()
    const entrance = await own.entranceAt(50, 50, { surveyed: false, territoryIds: [listed.id] })
    const [building] = await own.buildingsOf(entrance)

    await survey(building, INTERCOM)

    expect(await own.entrancesOf(listed.id)).toEqual([entrance])
  })
})

describe('buildings that share an entrance', () => {
  it('move with it when they join and when they leave', async () => {
    const near = await own.entranceAt(90, 50)
    const far = await own.entranceAt(190, 50)
    const [west, east] = [await zoneOf(WEST), await zoneOf(EAST)]
    const [[first], [second]] = [await own.buildingsOf(near), await own.buildingsOf(far)]
    expect([await own.entrancesOf(west), await own.entrancesOf(east)]).toEqual([[near], [far]])

    // Together, the entrance lies halfway, in the east.
    await run((tx, congregationId) => updateBuildingsInEntrance(tx, near, [first, second], congregationId, ACTOR))
    expect([await own.entrancesOf(west), await own.entrancesOf(east)]).toEqual([[], [near]])

    await run((tx, congregationId) => updateBuildingsInEntrance(tx, near, [first], congregationId, ACTOR))
    expect(await own.entrancesOf(west)).toEqual([near])
    const [apart] = await own.entrancesOf(east)
    expect(await own.buildingsOf(apart)).toEqual([second])
  })

  it('moves the entrance when one of its buildings is deleted', async () => {
    const near = await own.entranceAt(90, 50)
    const far = await own.entranceAt(190, 50)
    const [west, east] = [await zoneOf(WEST), await zoneOf(EAST)]
    const [[first], [second]] = [await own.buildingsOf(near), await own.buildingsOf(far)]
    await run((tx, congregationId) => updateBuildingsInEntrance(tx, near, [first, second], congregationId, ACTOR))
    expect(await own.entrancesOf(east)).toEqual([near])

    await run((tx, congregationId) => deleteBuilding(tx, second, congregationId, ACTOR))

    expect([await own.entrancesOf(west), await own.entrancesOf(east)]).toEqual([[near], []])
  })
})

describe('a building that changes', () => {
  it('moves to the zone of its new position', async () => {
    const [west, east] = [await zoneOf(WEST), await zoneOf(EAST)]
    const entrance = await own.entranceAt(50, 50)
    const [building] = await own.buildingsOf(entrance)
    const { lat: latitude, lng: longitude } = at(150, 50)

    await run((tx, congregationId) =>
      editBuilding(tx, building, congregationId, {
        address: { number: '1', street: 'Rue des Lilas', zip: '69001' },
        coordinates: { latitude, longitude },
        actorId: ACTOR,
      }),
    )

    expect([await own.entrancesOf(west), await own.entrancesOf(east)]).toEqual([[], [entrance]])
  })

  it('leaves its zone when deactivated and comes back when reactivated', async () => {
    const entrance = await own.entranceAt(50, 50)
    const west = await zoneOf(WEST)
    const [building] = await own.buildingsOf(entrance)

    await run((tx, congregationId) => toggleBuildingActive(tx, building, congregationId, false, ACTOR))
    expect(await own.entrancesOf(west)).toEqual([])
    await run((tx, congregationId) => toggleBuildingActive(tx, building, congregationId, true, ACTOR))
    expect(await own.entrancesOf(west)).toEqual([entrance])
  })

  it('leaves its zone when deactivated with others, or deleted', async () => {
    const entrances = [await own.entranceAt(20, 20), await own.entranceAt(40, 40), await own.entranceAt(60, 60)]
    const west = await zoneOf(WEST)
    const [[first], [second], [third]] = await Promise.all(entrances.map(own.buildingsOf))

    await run((tx, congregationId) =>
      deactivateBuildings(tx, { buildingIds: [first, second], congregationId, actorId: ACTOR }),
    )
    expect(await own.entrancesOf(west)).toEqual([entrances[2]])

    await run((tx, congregationId) => deleteBuilding(tx, third, congregationId, ACTOR))
    expect(await own.entrancesOf(west)).toEqual([])
  })
})

describe('a deleted territory', () => {
  it('leaves the entrances on a side it shared to its neighbour', async () => {
    const onTheLine = await own.entranceAt(100, 50)
    const [west, east] = [await zoneOf(WEST), await zoneOf(EAST)]
    expect(await own.entrancesOf(west)).toEqual([onTheLine])

    await run((tx, congregationId) => deleteTerritory(tx, west, congregationId, ACTOR))

    expect(await own.entrancesOf(east)).toEqual([onTheLine])
  })
})

describe('the whole congregation', () => {
  it('hands the locked buildings over when the telephone type is turned on', async () => {
    const openEarly = await own.entranceAt(20, 20, { access: TerritoryAccess.Code, isOpenEarly: true })
    const locked = await own.entranceAt(40, 40, { access: TerritoryAccess.Code, isOpenEarly: false })
    const other = await own.entranceAt(60, 60, { access: TerritoryAccess.Code, isOpenEarly: false })
    const west = await zoneOf(WEST)
    expect(await own.entrancesOf(west)).toEqual([openEarly, locked, other])

    await run(async (tx, congregationId) => {
      await setSetting(tx, TerritorySettingKey.TerritoryTypePhoneActive, 'true', congregationId)
      await followPhoneTypeSwitch(tx, { congregationId, actorId: ACTOR })
    })

    expect(await own.entrancesOf(west)).toEqual([openEarly])
  })

  it('is placed batch after batch', async () => {
    const west = await zoneOf(WEST)
    const entrances = [await own.entranceAt(20, 20), await own.entranceAt(40, 40), await own.entranceAt(60, 60)]

    await run((tx, congregationId) => followZonesEverywhere(tx, { congregationId, actorId: ACTOR, batchSize: 2 }))

    expect(await own.entrancesOf(west)).toEqual(entrances)
  })

  it('drops an entrance linked by hand to a zone it does not lie in', async () => {
    const west = await zoneOf(WEST)
    await own.entranceAt(500, 500, { territoryIds: [west], kind: EntranceKind.Residential })

    await run((tx, congregationId) => followZonesEverywhere(tx, { congregationId, actorId: ACTOR }))

    expect(await own.entrancesOf(west)).toEqual([])
  })
})
