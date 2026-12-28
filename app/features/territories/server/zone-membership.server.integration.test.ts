import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { at, EAST, PHONE_OFF, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { saveTerritoryZone } from './territory-zone.server'
import { lockZones, placeEntrancesInZones } from './zone-membership.server'

const { Classical } = TerritoryKindKey
let own: Awaited<ReturnType<typeof zoneFixture>>

beforeAll(async () => {
  own = await zoneFixture('place')
})
beforeEach(() => own.clear())
afterAll(() => own?.remove())

describe('placeEntrancesInZones', () => {
  const place = (type: TerritoryKindKey, entranceIds: number[]) =>
    withScope(own.congregationId, tx =>
      placeEntrancesInZones(tx, { congregationId: own.congregationId, type, entranceIds }, PHONE_OFF),
    )

  it('puts an entrance surveyed later into the zone it lies in', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, WEST)
    const later = await own.entranceAt(50, 50)

    expect(await place(Classical, [later])).toEqual([{ entranceId: later, from: [], to: territory.id }])
    expect(await own.entrancesOf(territory.id)).toEqual([later])
  })

  it('waits for a zone being saved, so that a building surveyed meanwhile is not missed', async () => {
    const territory = await own.territoryOf()
    const unsurveyed = await own.entranceAt(50, 50, { surveyed: false })
    let placed: Promise<unknown> = Promise.resolve()

    await withScope(own.congregationId, async tx => {
      await saveTerritoryZone(
        tx,
        { territoryId: territory.id, zone: WEST, congregationId: own.congregationId, actorId: 1 },
        PHONE_OFF,
      )
      placed = withScope(own.congregationId, async other => {
        await other.building.updateMany({
          where: { congregationId: own.congregationId },
          data: { prospectionDate: new Date('2026-06-01') },
        })
        await placeEntrancesInZones(
          other,
          { congregationId: own.congregationId, type: Classical, entranceIds: [unsurveyed] },
          PHONE_OFF,
        )
      })
      await own.someoneWaits()
    })
    await placed

    expect(await own.entrancesOf(territory.id)).toEqual([unsurveyed])
  })

  it('waits for a type being switched to zones, then follows them', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, WEST)
    await own.setMode(Classical, 'Entrance')
    const entrance = await own.entranceAt(50, 50)
    let placed: Promise<unknown> = Promise.resolve()

    await withScope(own.congregationId, async tx => {
      await lockZones(tx, own.congregationId)
      await tx.territoryKind.updateMany({
        where: { key: Classical, congregationId: own.congregationId },
        data: { mode: 'Zone' },
      })
      placed = place(Classical, [entrance])
      await own.someoneWaits()
    })
    await placed

    expect(await own.entrancesOf(territory.id)).toEqual([entrance])
  })

  it('leaves out an entrance of another kind', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, WEST)
    const shop = await own.entranceAt(50, 50, { kind: EntranceKind.Commerce })

    expect(await place(Classical, [shop])).toEqual([])
  })

  it('follows an entrance that moves to another zone, out of both, then off the map', async () => {
    const [west, east] = [await own.territoryOf(), await own.territoryOf()]
    const entranceId = await own.entranceAt(50, 50)
    await own.save(west.id, WEST)
    await own.save(east.id, EAST)
    const moveTo = async (position: { lat: number; lng: number } | null) => {
      await withScope(own.congregationId, tx =>
        tx.buildingEntrance.update({
          where: { id: entranceId },
          data: { latitude: position?.lat ?? null, longitude: position?.lng ?? null },
        }),
      )
      return place(Classical, [entranceId])
    }

    expect(await moveTo(at(150, 50))).toEqual([{ entranceId, from: [west.id], to: east.id }])
    expect(await moveTo(at(500, 500))).toEqual([{ entranceId, from: [east.id], to: null }])
    await moveTo(at(50, 50))
    expect(await moveTo(null)).toEqual([{ entranceId, from: [west.id], to: null }])
  })

  it('says nothing moved the second time', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, WEST)
    const later = await own.entranceAt(50, 50)
    await place(Classical, [later])

    expect(await place(Classical, [later])).toEqual([])
  })

  it('takes a deactivated entrance out of its zone', async () => {
    const territory = await own.territoryOf()
    const entrance = await own.entranceAt(50, 50)
    await own.save(territory.id, WEST)
    await withScope(own.congregationId, tx =>
      tx.building.updateMany({ where: { congregationId: own.congregationId }, data: { active: false } }),
    )

    expect(await place(Classical, [entrance])).toEqual([{ entranceId: entrance, from: [territory.id], to: null }])
    expect(await own.entrancesOf(territory.id)).toEqual([])
  })

  it('leaves the list of a territory with no zone alone', async () => {
    const drawn = await own.territoryOf()
    const listed = await own.territoryOf()
    await own.save(drawn.id, WEST)
    const away = await own.entranceAt(500, 500, { territoryIds: [listed.id] })
    const unsurveyed = await own.entranceAt(50, 50, { territoryIds: [listed.id], surveyed: false })

    expect(await place(Classical, [away, unsurveyed])).toEqual([])
    expect(await own.entrancesOf(listed.id)).toEqual([away, unsurveyed])
  })

  it('never touches a type made by entrance, even with zones kept from before', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, WEST)
    await own.setMode(Classical, 'Entrance')
    const later = await own.entranceAt(50, 50)

    expect(await place(Classical, [later])).toEqual([])
    expect(await own.entrancesOf(territory.id)).toEqual([])
  })
})
