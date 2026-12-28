import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { at, EAST, PHONE_OFF, rectangle, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { previewTerritoryZone } from './territory-zone-preview.queries'

const { Classical } = TerritoryKindKey
let own: Awaited<ReturnType<typeof zoneFixture>>

beforeAll(async () => {
  own = await zoneFixture('preview')
})
beforeEach(() => own.clear())
afterAll(() => own?.remove())

const preview = (territoryId: number | null, zone: ZonePoint[]) =>
  withScope(own.congregationId, tx =>
    previewTerritoryZone(tx, { territoryId, type: Classical, zone, congregationId: own.congregationId }, PHONE_OFF),
  )
const ids = (rows: { id: number }[]) => rows.map(row => row.id).sort((a, b) => a - b)

describe('previewTerritoryZone', () => {
  it('says what a first zone takes, from whom, and what leaves the list', async () => {
    const [mine, listed] = [await own.territoryOf(), await own.territoryOf()]
    const free = await own.entranceAt(10, 10)
    const taken = await own.entranceAt(20, 20, { territoryIds: [listed.id] })
    const kept = await own.entranceAt(30, 30, { territoryIds: [mine.id] })
    const out = await own.entranceAt(500, 50, { territoryIds: [mine.id] })
    await own.entranceAt(40, 40, { surveyed: false })

    const result = await preview(mine.id, WEST)

    expect(ids(result.entrances)).toEqual([free, taken, kept])
    expect(result.entering).toEqual([
      { id: free, from: [] },
      { id: taken, from: [{ id: listed.id, number: listed.number, drawn: false }] },
    ])
    expect(result.leaving.map(({ entrance, to }) => [entrance.id, to])).toEqual([[out, null]])
  })

  it('changes nothing', async () => {
    const [mine, listed] = [await own.territoryOf(), await own.territoryOf()]
    const taken = await own.entranceAt(20, 20, { territoryIds: [listed.id] })

    await preview(mine.id, WEST)

    expect(await own.storedZone(mine.id)).toBeNull()
    expect(await own.entrancesOf(listed.id)).toEqual([taken])
    expect(await own.auditsOf(mine.id)).toEqual([])
  })

  it('names the neighbour that gets an entrance on the side it shared', async () => {
    const [west, east] = [await own.territoryOf(), await own.territoryOf()]
    const onTheLine = await own.entranceAt(100, 50)
    await own.save(west.id, WEST)
    await own.save(east.id, EAST)

    const result = await preview(west.id, rectangle(0, 0, 50, 100))

    expect(result.leaving.map(({ entrance, to }) => [entrance.id, to])).toEqual([
      [onTheLine, { id: east.id, number: east.number, drawn: true }],
    ])
  })

  it('leaves a shared side to the neighbour when the territory is not created yet', async () => {
    const west = await own.territoryOf()
    await own.save(west.id, WEST)
    await own.entranceAt(100, 50)
    const inside = await own.entranceAt(150, 50)
    expect(ids((await preview(null, EAST)).entrances)).toEqual([inside])
  })

  it('announces what the save then does, over a mixed neighbourhood', async () => {
    const [older, mine, listed] = [await own.territoryOf(), await own.territoryOf(), await own.territoryOf()]
    await own.save(older.id, EAST)
    await own.save(mine.id, rectangle(0, 0, 60, 100))
    for (const [east, north] of [
      [10, 10],
      [60, 50],
      [80, 20],
      [100, 50],
      [100.03, 80],
      [130, 50],
    ]) {
      await own.entranceAt(east, north)
    }
    await own.entranceAt(90, 90, { territoryIds: [listed.id] })
    await own.entranceAt(20, 60, { territoryIds: [mine.id], placed: false })
    const next = [at(30, 0), at(100, 0), at(100, 100), at(30, 100)]

    const announced = await preview(mine.id, next)
    const moves = await own.save(mine.id, next)

    const entered = moves.filter(move => move.to === mine.id).map(move => ({ id: move.entranceId, from: move.from }))
    const left = moves.filter(move => move.from.includes(mine.id)).map(move => [move.entranceId, move.to])
    expect(announced.entering.map(({ id, from }) => ({ id, from: from.map(territory => territory.id) }))).toEqual(
      entered,
    )
    expect(announced.leaving.map(({ entrance, to }) => [entrance.id, to?.id ?? null])).toEqual(left)
    expect(ids(announced.entrances)).toEqual(await own.entrancesOf(mine.id))
    expect(entered.length).toBeGreaterThan(0)
    expect(left.length).toBeGreaterThan(0)
  })

  it('keeps a shared side for the territory drawn again when it is the older one, as the save does', async () => {
    const [mine, younger] = [await own.territoryOf(), await own.territoryOf()]
    const onTheLine = await own.entranceAt(100, 50)
    await own.save(younger.id, EAST)
    expect(await own.entrancesOf(younger.id)).toEqual([onTheLine])

    const announced = await preview(mine.id, WEST)
    await own.save(mine.id, WEST)

    expect(announced.entering.map(({ id, from }) => [id, from.map(territory => territory.id)])).toEqual([
      [onTheLine, [younger.id]],
    ])
    expect(await own.entrancesOf(mine.id)).toEqual([onTheLine])
  })

  it('counts each surveyed building behind an entrance', async () => {
    const mine = await own.territoryOf()
    const entrance = await own.entranceAt(50, 50)
    const [first] = await own.buildingsOf(entrance)
    const ids = await withScope(own.congregationId, async tx => {
      const add = (surveyed: boolean) =>
        tx.building.create({
          data: {
            number: surveyed ? '90' : '91',
            street: 'Rue des Lilas',
            zip: '69001',
            active: true,
            prospectionDate: surveyed ? new Date('2026-05-02') : null,
            congregationId: own.congregationId,
            entrances: { connect: { id: entrance } },
          },
        })
      return [(await add(true)).id, (await add(false)).id]
    })

    const [row] = (await preview(mine.id, WEST)).entrances

    expect(row.surveyedBuildingIds).toEqual([first, ids[0]])
  })
})
