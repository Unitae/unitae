import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { type KindKey, TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { buildingProspectionSchema } from '~/features/territories/schemas/building-prospection.schema'
import { setSetting } from '~/shared/domain/settings.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { createOwnKind, HOSTEL } from '~/tests/helpers/territory-kinds'
import { at, EAST, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { deactivateBuildings } from './deactivate-buildings.server'
import { deleteBuilding } from './delete-building.server'
import { deleteTerritory } from './delete-territory.server'
import { editBuilding } from './edit-building.server'
import { followPhoneTypeSwitch, followZonesEverywhere } from './follow-zones.server'
import { saveBuildingProspection } from './save-building-prospection.server'
import { toggleBuildingActive } from './toggle-building-active.server'
import { updateBuildingsInEntrance } from './update-buildings-in-entrance.server'
import { lockZones } from './zone-membership.server'

const { Classical, Phone, Commerces } = TerritoryKindKey
const ACTOR = 7
// Built in once: a congregation that used it kept it as a type of its own, under its old key.
const HOTEL = { key: 'Hotel', letter: 'H' }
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

async function zoneOf(zone: { lat: number; lng: number }[], type: KindKey = Classical) {
  const { id } = await own.territoryOf(type)
  await own.save(id, zone)
  return id
}

const everyTypeByEntrance = () =>
  run((tx, congregationId) =>
    tx.territoryKind.updateMany({ where: { congregationId }, data: { mode: 'Entrance', isSurveyed: true } }),
  )

beforeAll(async () => {
  own = await zoneFixture('follow')
  await run((tx, congregationId) => createOwnKind(tx, congregationId, HOTEL))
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

    const zoneEntries = (await own.auditsOf(west)).filter(({ action }) => action === 'territory.zone_entrances.changed')
    expect(zoneEntries).toEqual([
      { action: 'territory.zone_entrances.changed', actorId: ACTOR, metadata: { entered: [entrance], left: [] } },
    ])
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

  it('places the homes added to a building that had only a shop', async () => {
    const west = await zoneOf(WEST)
    const shop = await own.entranceAt(50, 50, { kind: EntranceKind.Commerce, access: null })
    const [building] = await own.buildingsOf(shop)

    await survey(building, INTERCOM)

    const [homes] = await own.entrancesOf(west)
    expect(await own.buildingsOf(homes)).toEqual([building])
  })

  it.each([
    ['a type of the congregation', HOSTEL.key],
    ['a type every congregation used to have', HOTEL.key],
  ])('joins the zone of %s when ticked, and leaves it when unticked', async (_, type) => {
    const zone = await zoneOf(WEST, type)
    const [building] = await own.buildingsOf(await own.entranceAt(50, 50))

    await survey(building, { ...INTERCOM, 'own-kinds': [type], 'own-kinds-shown': [type] })
    expect(await own.entrancesOf(zone)).toHaveLength(1)

    await survey(building, { ...INTERCOM, 'own-kinds-shown': [type] })
    expect(await own.entrancesOf(zone)).toEqual([])
  })

  it('gives its new entrance a position where every type is made by entrance', async () => {
    await everyTypeByEntrance()
    const [building] = await own.buildingsOf(await own.entranceAt(50, 50))

    await survey(building, { ...INTERCOM, 'own-kinds': [HOSTEL.key], 'own-kinds-shown': [HOSTEL.key] })

    const hostel = await run(tx =>
      tx.buildingEntrance.findFirstOrThrow({ where: { territoryKind: { key: HOSTEL.key } } }),
    )
    expect(hostel.latitude).toBeCloseTo(at(50, 50).lat, 9)
    expect(hostel.longitude).toBeCloseTo(at(50, 50).lng, 9)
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
    const drawn = await zoneOf(WEST)
    const listed = await own.territoryOf()
    await own.setMode(Classical, 'Entrance')
    const entrance = await own.entranceAt(50, 50, { surveyed: false, territoryIds: [listed.id] })
    const [building] = await own.buildingsOf(entrance)

    await survey(building, INTERCOM)

    expect(await own.entrancesOf(listed.id)).toEqual([entrance])
    expect(await own.entrancesOf(drawn)).toEqual([])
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

  it('are placed by their own position once apart, not by the territory they shared', async () => {
    // Together, the entrance lies in the west; the second building is in the east.
    const near = await own.entranceAt(10, 50)
    const [[first], [second]] = [await own.buildingsOf(near), await own.buildingsOf(await own.entranceAt(110, 50))]
    await run((tx, congregationId) => updateBuildingsInEntrance(tx, near, [first, second], congregationId, ACTOR))
    const [west, east] = [await zoneOf(WEST), await zoneOf(EAST)]
    expect([await own.entrancesOf(west), await own.entrancesOf(east)]).toEqual([[near], []])

    await run((tx, congregationId) => updateBuildingsInEntrance(tx, near, [first], congregationId, ACTOR))

    expect(await own.entrancesOf(west)).toEqual([near])
    const [apart] = await own.entrancesOf(east)
    expect(await own.buildingsOf(apart)).toEqual([second])
  })

  it('move the entrance they leave to join another', async () => {
    const left = await own.entranceAt(90, 50)
    const joined = await own.entranceAt(150, 50)
    const [[first], [second]] = [await own.buildingsOf(left), await own.buildingsOf(await own.entranceAt(190, 50))]
    const [third] = await own.buildingsOf(joined)
    await run((tx, congregationId) => updateBuildingsInEntrance(tx, left, [first, second], congregationId, ACTOR))
    const [west, east] = [await zoneOf(WEST), await zoneOf(EAST)]
    expect([await own.entrancesOf(west), await own.entrancesOf(east)]).toEqual([[], [left, joined]])

    await run((tx, congregationId) => updateBuildingsInEntrance(tx, joined, [third, second], congregationId, ACTOR))

    expect([await own.entrancesOf(west), await own.entrancesOf(east)]).toEqual([[left], [joined]])
  })

  it('leave it their figures and their position when one of them is deleted', async () => {
    const near = await own.entranceAt(90, 50, { phones: 2 })
    const far = await own.entranceAt(190, 50, { phones: 3 })
    const [west, east] = [await zoneOf(WEST), await zoneOf(EAST)]
    const [[first], [second]] = [await own.buildingsOf(near), await own.buildingsOf(far)]
    await run((tx, congregationId) => updateBuildingsInEntrance(tx, near, [first, second], congregationId, ACTOR))
    expect(await own.entrancesOf(east)).toEqual([near])

    await run((tx, congregationId) => deleteBuilding(tx, second, congregationId, ACTOR))

    expect([await own.entrancesOf(west), await own.entrancesOf(east)]).toEqual([[near], []])
    const { homes, phones } = await run(tx => tx.buildingEntrance.findUniqueOrThrow({ where: { id: near } }))
    expect({ homes, phones }).toEqual({ homes: 5, phones: 2 })
  })
})

describe('a deleted building', () => {
  it('goes with its survey: its figures, and the entrances only it had', async () => {
    await everyTypeByEntrance()
    const listed = await own.territoryOf()
    const other = await own.entranceAt(20, 20, { territoryIds: [listed.id] })
    const [building] = await own.buildingsOf(await own.entranceAt(50, 50, { territoryIds: [listed.id] }))
    await survey(building, { ...INTERCOM, homes: '8', hotel: 'on' })

    await run((tx, congregationId) => deleteBuilding(tx, building, congregationId, ACTOR))

    expect(await own.entrancesOf(listed.id)).toEqual([other])
    expect(await run(tx => tx.buildingEntrance.count())).toBe(1)
    expect(await run(tx => tx.buildingResidentialData.count())).toBe(1)
  })

  it('takes its phones out of an entrance that held its figures without being its own', async () => {
    const holder = await own.entranceAt(50, 50)
    const phones = await zoneOf(WEST, Phone)
    const [building] = await own.buildingsOf(await own.entranceAt(80, 80))
    await run(async tx => {
      await tx.buildingResidentialData.updateMany({
        where: { buildingId: building },
        data: { entranceId: holder, phones: 4 },
      })
      await tx.buildingEntrance.update({
        where: { id: holder },
        data: { phones: 4, territories: { connect: { id: phones } } },
      })
    })

    await run((tx, congregationId) => deleteBuilding(tx, building, congregationId, ACTOR))

    expect(await own.entrancesOf(phones)).toEqual([])
  })
})

describe('two people at once', () => {
  const deferred = () => {
    let resolve = () => {}
    const promise = new Promise<void>(done => {
      resolve = done
    })
    return { promise, resolve }
  }

  it('waits for the zones before touching a building, so that neither blocks the other', async () => {
    const entrance = await own.entranceAt(50, 50)
    const west = await zoneOf(WEST)
    const [building] = await own.buildingsOf(entrance)
    const [locked, finish] = [deferred(), deferred()]

    const saving = run(async (tx, congregationId) => {
      await lockZones(tx, congregationId)
      locked.resolve()
      await finish.promise
      await tx.$queryRaw`SELECT id FROM "Building" WHERE id = ${building} FOR UPDATE NOWAIT`
    })
    await locked.promise
    const deactivating = run((tx, congregationId) => toggleBuildingActive(tx, building, congregationId, false, ACTOR))
    await own.someoneWaits()
    finish.resolve()

    await Promise.all([saving, deactivating])
    expect(await own.entrancesOf(west)).toEqual([])
  })

  it('does not wait where every type is made by entrance', async () => {
    await everyTypeByEntrance()
    const [building] = await own.buildingsOf(await own.entranceAt(50, 50))

    await run(async (tx, congregationId) => {
      await lockZones(tx, congregationId)
      // On another connection: it would wait for this transaction until it times out.
      await run((other, id) => toggleBuildingActive(other, building, id, false, ACTOR))
    })

    expect(await run(tx => tx.building.count({ where: { active: false } }))).toBe(1)
  })

  it('leaves to the neighbour an entrance that joined while the territory was being deleted', async () => {
    const [west, east] = [await zoneOf(WEST), await zoneOf(EAST)]
    const onTheLine = await own.entranceAt(100, 50, { active: false })
    const [building] = await own.buildingsOf(onTheLine)
    const [joined, finish] = [deferred(), deferred()]

    const activating = run(async (tx, congregationId) => {
      await toggleBuildingActive(tx, building, congregationId, true, ACTOR)
      joined.resolve()
      await finish.promise
    })
    await joined.promise
    const deleting = run((tx, congregationId) => deleteTerritory(tx, west, congregationId, ACTOR))
    await own.someoneWaits()
    finish.resolve()

    await Promise.all([activating, deleting])
    expect(await own.entrancesOf(east)).toEqual([onTheLine])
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
  it('takes the locked buildings out of door-to-door zones while the telephone type is on', async () => {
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

    await run(async (tx, congregationId) => {
      await setSetting(tx, TerritorySettingKey.TerritoryTypePhoneActive, 'false', congregationId)
      await followPhoneTypeSwitch(tx, { congregationId, actorId: ACTOR })
    })
    expect(await own.entrancesOf(west)).toEqual([openEarly, locked, other])
  })

  it('is placed batch after batch', async () => {
    const west = await zoneOf(WEST)
    const entrances = [await own.entranceAt(20, 20), await own.entranceAt(40, 40), await own.entranceAt(60, 60)]

    await run((tx, congregationId) => followZonesEverywhere(tx, { congregationId, actorId: ACTOR, batchSize: 2 }))

    expect(await own.entrancesOf(west)).toEqual(entrances)
    const zoneEntries = (await own.auditsOf(west)).filter(({ action }) => action === 'territory.zone_entrances.changed')
    expect(zoneEntries.map(({ metadata }) => metadata)).toEqual([{ entered: entrances, left: [] }])
  })

  it('drops an entrance linked by hand to a zone it does not lie in', async () => {
    const west = await zoneOf(WEST)
    await own.entranceAt(500, 500, { territoryIds: [west], kind: EntranceKind.Residential })

    await run((tx, congregationId) => followZonesEverywhere(tx, { congregationId, actorId: ACTOR }))

    expect(await own.entrancesOf(west)).toEqual([])
  })
})
