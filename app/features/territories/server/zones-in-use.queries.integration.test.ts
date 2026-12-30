import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { at, EAST, rectangle, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { listAssignableTerritories } from './assignable-territories.queries'
import { getAssignPanel } from './attribution-panel.queries'
import { getMapArea } from './map-area.queries'
import { computeFilters } from './territory-filters.server'
import { listTerritoryRows } from './territory-list.queries'
import { getTerritoryPage } from './territory-page.queries'
import { listZonesInUse, territoriesAround, zoneToDrawWhere } from './zones-in-use.queries'

// What the lists, the pages and the address search read of the zones. A kind made of lists shows none of it, even when
// its territories kept a zone.

const { Classical, Commerces } = TerritoryKindKey
const TODAY = '2026-12-28'
let own: Awaited<ReturnType<typeof zoneFixture>>
let other: Awaited<ReturnType<typeof zoneFixture>>

beforeAll(async () => {
  own = await zoneFixture('in-use')
  other = await zoneFixture('in-use-other')
})
beforeEach(async () => {
  await own.clear()
  await other.clear()
})
afterAll(async () => {
  await own?.remove()
  await other?.remove()
})

const zones = () => withScope(own.congregationId, tx => listZonesInUse(tx, own.congregationId))
const page = (id: number) => withScope(own.congregationId, tx => getTerritoryPage(tx, own.congregationId, id))
const rows = (place: { lat: number; lng: number } | null = null, search = '') =>
  withScope(own.congregationId, async tx => {
    const inUse = await listZonesInUse(tx, own.congregationId)
    const where = computeFilters(new URLSearchParams(search === '' ? {} : { search }), {
      around: territoriesAround(inUse, place),
    })
    return listTerritoryRows(tx, own.congregationId, {
      where,
      today: TODAY,
      campaignMode: false,
      origin: place ?? undefined,
      zones: inUse,
    })
  })

describe('listZonesInUse', () => {
  it('gives the drawn zones of the kinds made by zone, each corner once', async () => {
    const [drawn, toDraw] = [await own.territoryOf(), await own.territoryOf()]
    await own.save(drawn.id, WEST)

    const result = await zones()

    expect([...result.keys()]).toEqual([drawn.id])
    expect(result.get(drawn.id)).toEqual(WEST)
    expect(result.has(toDraw.id)).toBe(false)
  })

  it('leaves out a zone kept by a kind that went back to entrances, and another congregation’s', async () => {
    const [kept, theirs] = [await own.territoryOf(), await other.territoryOf()]
    await own.save(kept.id, WEST)
    await other.save(theirs.id, WEST)
    await own.setMode(Classical, 'Entrance')

    expect((await zones()).size).toBe(0)
  })
})

describe('zoneToDrawWhere', () => {
  const toDraw = () =>
    withScope(own.congregationId, async tx => {
      const where = await zoneToDrawWhere(tx, own.congregationId)
      return where && (await tx.territory.findMany({ where, select: { id: true } })).map(row => row.id)
    })

  it('keeps the territories by zone that have none yet', async () => {
    const [drawn, waiting, listed] = [
      await own.territoryOf(),
      await own.territoryOf(),
      await own.territoryOf(Commerces),
    ]
    await own.save(drawn.id, WEST)
    await own.setMode(Commerces, 'Entrance')

    expect(await toDraw()).toEqual([waiting.id])
    expect(await toDraw()).not.toContain(listed.id)
  })

  it('is nothing to filter on when every kind is made of entrances', async () => {
    await withScope(own.congregationId, tx =>
      tx.territoryKind.updateMany({
        where: { congregationId: own.congregationId },
        data: { mode: 'Entrance', isSurveyed: true },
      }),
    )

    expect(await toDraw()).toBeNull()
  })
})

describe('a territory made by zone, in the lists', () => {
  it('counts the surveyed buildings in its zone, and none for a list', async () => {
    const [drawn, empty, toDraw] = [await own.territoryOf(), await own.territoryOf(), await own.territoryOf()]
    await own.entranceAt(10, 10)
    await own.entranceAt(20, 20)
    await own.entranceAt(30, 30, { surveyed: false })
    await own.entranceAt(900, 900, { territoryIds: [toDraw.id] })
    await own.save(drawn.id, WEST)
    await own.save(empty.id, EAST)
    const expected = { [drawn.id]: 2, [empty.id]: 0, [toDraw.id]: null }

    const listed = await rows()
    const assignable = await withScope(own.congregationId, async tx =>
      listAssignableTerritories(tx, own.congregationId, {
        where: {},
        today: TODAY,
        yearStart: new Date('2026-09-01'),
        campaignMode: false,
        zones: await listZonesInUse(tx, own.congregationId),
      }),
    )

    expect(Object.fromEntries(listed.map(row => [row.id, row.quantity.buildings]))).toEqual(expected)
    expect(Object.fromEntries(assignable.map(row => [row.id, row.quantity.buildings]))).toEqual(expected)
    for (const [id, buildings] of Object.entries(expected)) {
      const panel = await withScope(own.congregationId, tx => getAssignPanel(tx, own.congregationId, Number(id), TODAY))
      expect(panel?.territory.quantity.buildings).toBe(buildings)
    }
  })

  it('is found by an address nobody surveyed, and measured from its zone', async () => {
    const [around, near] = [await own.territoryOf(), await own.territoryOf()]
    await own.save(around.id, WEST)
    await own.save(near.id, EAST)

    const found = await rows(at(40, 50), '27 rue Voltaire')
    const all = await rows(at(40, 50))

    expect(found.map(row => row.id)).toEqual([around.id])
    expect(all.find(row => row.id === around.id)?.distance).toBe(0)
    expect(all.find(row => row.id === near.id)?.distance).toBeCloseTo(60, 0)
  })

  it('is not found through a zone its kind no longer uses', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, WEST)
    await own.setMode(Classical, 'Entrance')

    expect(await rows(at(40, 50), '27 rue Voltaire')).toEqual([])
  })
})

describe('the page of a territory made by zone', () => {
  it('has its zone and its surveyed buildings', async () => {
    const territory = await own.territoryOf()
    await own.entranceAt(10, 10)
    await own.save(territory.id, WEST)

    expect(await page(territory.id)).toMatchObject({ made: { by: 'zone', zone: WEST }, surveyedBuildings: 1 })
  })

  it('has no zone before it is drawn, nor once its kind is back to entrances', async () => {
    const territory = await own.territoryOf()
    expect((await page(territory.id))?.made).toEqual({ by: 'zone', zone: null })

    await own.save(territory.id, WEST)
    await own.setMode(Classical, 'Entrance')
    expect((await page(territory.id))?.made).toEqual({ by: 'entrance' })
  })
})

describe('the congregation’s part of the map', () => {
  it('reaches a zone with nothing surveyed in it', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, rectangle(5000, 5000, 5100, 5100))

    const result = await withScope(own.congregationId, tx => getMapArea(tx, own.congregationId))

    const corner = at(5100, 5100)
    expect(result?.area.neLat).toBeGreaterThan(corner.lat)
    expect(result?.area.swLat).toBeLessThan(corner.lat)
  })
})
