import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { HOSTEL, MARKET } from '~/tests/helpers/territory-kinds'
import { EAST, PHONE_OFF, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { getEntrancesInBbox } from './buildings.server'
import { getZoning } from './territory-zoning.queries'

const { Classical, Commerces, Phone } = TerritoryKindKey
let own: Awaited<ReturnType<typeof zoneFixture>>

beforeAll(async () => {
  own = await zoneFixture('zoning')
})
beforeEach(() => own.clear())
afterAll(() => own?.remove())

const zoningOf = (territoryId: number | null) =>
  withScope(own.congregationId, tx => getZoning(tx, own.congregationId, [Classical, Commerces], territoryId))

describe('getZoning', () => {
  it('gives the zone, each corner once, and the neighbours of the type', async () => {
    const [mine, east] = [await own.territoryOf(), await own.territoryOf()]
    const phone = await own.territoryOf(Phone)
    await own.save(mine.id, WEST)
    await own.save(east.id, EAST)
    await own.save(phone.id, WEST)

    const zoning = await zoningOf(mine.id)

    expect(zoning[Classical]).toEqual({
      zone: WEST,
      neighbours: [{ id: east.id, number: east.number, zone: EAST }],
      surveyed: true,
    })
    expect(zoning[Commerces]).toEqual({ zone: null, neighbours: [], surveyed: true })
  })

  it('tells a type whose buildings are never surveyed from one whose are', async () => {
    await own.setMode(HOSTEL.key, 'Zone')
    const zoning = await withScope(own.congregationId, tx =>
      getZoning(tx, own.congregationId, [HOSTEL.key, MARKET.key], null),
    )
    expect(zoning).toMatchObject({ [HOSTEL.key]: { surveyed: true }, [MARKET.key]: { surveyed: false } })
  })

  it('leaves out a type made by entrance, even one that has zones from before', async () => {
    await own.save((await own.territoryOf()).id, WEST)
    await own.setMode(Classical, 'Entrance')
    expect(Object.keys(await zoningOf(null))).toEqual([Commerces])
  })
})

describe('the map of a territory made by zone', () => {
  it('shows its own entrances and those a zone would take, not the others', async () => {
    const mine = await own.territoryOf()
    const fits = await own.entranceAt(10, 10)
    const listed = await own.entranceAt(20, 10, { territoryIds: [mine.id], access: null })
    const noWayIn = await own.entranceAt(30, 10, { access: null })
    await own.entranceAt(40, 10, { kind: EntranceKind.Commerce })
    const bbox = { swLat: 45, swLng: 4, neLat: 46, neLng: 5 }
    const shown = (byZone: boolean) =>
      withScope(own.congregationId, async tx => {
        const { entrances } = await getEntrancesInBbox(tx, own.congregationId, mine.id, Classical, bbox, {
          ...PHONE_OFF,
          byZone,
        })
        return entrances.map(entrance => entrance.id).sort((a, b) => a - b)
      })

    expect(await shown(true)).toEqual([fits, listed])
    expect(await shown(false)).toEqual([fits, listed, noWayIn])
  })
})
