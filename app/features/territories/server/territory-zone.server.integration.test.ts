import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { at, EAST, PHONE_OFF, PHONE_ON, rectangle, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { saveTerritoryZone, ZoneOverlapError } from './territory-zone.server'

const { Classical, Phone } = TerritoryKindKey
let own: Awaited<ReturnType<typeof zoneFixture>>
let other: Awaited<ReturnType<typeof zoneFixture>>

beforeAll(async () => {
  own = await zoneFixture('own')
  other = await zoneFixture('other')
})
beforeEach(() => own.clear())
afterAll(async () => {
  await own?.remove()
  await other?.remove()
})

describe('the mode of a type', () => {
  it('is by entrance until someone changes it', async () => {
    const kind = await withScope(own.congregationId, tx =>
      tx.territoryKind.create({ data: { key: TerritoryKindKey.Hotel, congregationId: own.congregationId } }),
    )
    expect(kind.mode).toBe('Entrance')
  })
})

describe('saveTerritoryZone', () => {
  it('stores the zone closed, and gives the territory the entrances inside', async () => {
    const territory = await own.territoryOf()
    const inside = await own.entranceAt(50, 50)
    await own.entranceAt(150, 50)

    await own.save(territory.id, WEST)

    expect(await own.storedZone(territory.id)).toEqual([...WEST, WEST[0]])
    expect(await own.entrancesOf(territory.id)).toEqual([inside])
  })

  it('accepts a zone with nothing surveyed in it', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, WEST)
    expect(await own.entrancesOf(territory.id)).toEqual([])
  })

  it('takes only what fits the type: surveyed, active, placed, of its kind, with a way in', async () => {
    const territory = await own.territoryOf()
    const fits = await own.entranceAt(10, 10)
    await own.entranceAt(20, 10, { surveyed: false })
    await own.entranceAt(30, 10, { active: false })
    await own.entranceAt(40, 10, { placed: false })
    await own.entranceAt(50, 10, { kind: EntranceKind.Commerce })
    await own.entranceAt(60, 10, { access: null })

    await own.save(territory.id, WEST)

    expect(await own.entrancesOf(territory.id)).toEqual([fits])
  })

  it('leaves the code entrances still locked in the morning to the telephone when it is active', async () => {
    const doors = await own.territoryOf()
    const phones = await own.territoryOf(Phone)
    const openEarly = await own.entranceAt(10, 10, { access: TerritoryAccess.Code, isOpenEarly: true })
    const locked = await own.entranceAt(20, 10, { access: TerritoryAccess.Code, isOpenEarly: false })

    await own.save(doors.id, WEST, PHONE_ON)
    await own.save(phones.id, WEST, PHONE_ON)

    expect(await own.entrancesOf(doors.id)).toEqual([openEarly])
    expect(await own.entrancesOf(phones.id)).toEqual([locked])
  })

  it('lets the zones of two types cover the same ground, and the same entrance be in both', async () => {
    const doors = await own.territoryOf()
    const phones = await own.territoryOf(Phone)
    const both = await own.entranceAt(10, 10, { phones: 3 })

    await own.save(doors.id, WEST)
    await own.save(phones.id, WEST)

    expect(await own.entrancesOf(doors.id)).toEqual([both])
    expect(await own.entrancesOf(phones.id)).toEqual([both])
  })

  it('lets go of what a redrawn zone leaves out', async () => {
    const territory = await own.territoryOf()
    const kept = await own.entranceAt(20, 20)
    const left = await own.entranceAt(80, 80)
    await own.save(territory.id, WEST)
    expect(await own.entrancesOf(territory.id)).toEqual([kept, left])

    await own.save(territory.id, rectangle(0, 0, 50, 50))

    expect(await own.entrancesOf(territory.id)).toEqual([kept])
  })

  it('replaces the list a territory had before its first zone', async () => {
    const territory = await own.territoryOf()
    await own.entranceAt(150, 50, { territoryIds: [territory.id] })
    await own.entranceAt(60, 60, { territoryIds: [territory.id], surveyed: false })
    const inside = await own.entranceAt(50, 50)

    await own.save(territory.id, WEST)

    expect(await own.entrancesOf(territory.id)).toEqual([inside])
  })

  it('takes the entrances inside from a territory that has no zone yet, and leaves it the others', async () => {
    const drawn = await own.territoryOf()
    const listed = await own.territoryOf()
    const taken = await own.entranceAt(50, 50, { territoryIds: [listed.id] })
    const kept = await own.entranceAt(500, 50, { territoryIds: [listed.id] })

    const moves = await own.save(drawn.id, WEST)

    expect(await own.entrancesOf(drawn.id)).toEqual([taken])
    expect(await own.entrancesOf(listed.id)).toEqual([kept])
    expect(moves).toEqual([{ entranceId: taken, from: [listed.id], to: drawn.id }])
  })

  it('refuses to overlap a zone of the same type, names it, and changes nothing', async () => {
    const west = await own.territoryOf()
    const next = await own.territoryOf()
    const inside = await own.entranceAt(90, 50)
    await own.save(west.id, WEST)

    const attempt = own.save(next.id, rectangle(80, 0, 200, 100))

    await expect(attempt).rejects.toBeInstanceOf(ZoneOverlapError)
    await expect(attempt).rejects.toMatchObject({ territories: [{ id: west.id, number: west.number }] })
    expect(await own.entrancesOf(west.id)).toEqual([inside])
  })

  it('refuses before it writes, for a caller that goes on with its transaction', async () => {
    const [west, next] = [await own.territoryOf(), await own.territoryOf()]
    await own.save(west.id, WEST)

    const zone = await withScope(own.congregationId, async tx => {
      const target = { territoryId: next.id, zone: WEST, congregationId: own.congregationId, actorId: 1 }
      await expect(saveTerritoryZone(tx, target, PHONE_OFF)).rejects.toBeInstanceOf(ZoneOverlapError)
      return (await tx.territory.findUniqueOrThrow({ where: { id: next.id } })).zone
    })

    expect(zone).toBeNull()
  })

  it('records who drew the zone, what entered and where it came from', async () => {
    const [drawn, listed] = [await own.territoryOf(), await own.territoryOf()]
    await own.entranceAt(50, 50, { territoryIds: [listed.id] })
    await own.entranceAt(60, 60)

    await own.save(drawn.id, WEST)

    expect(await own.lastAudit(drawn.id)).toEqual({
      action: 'territory.updated',
      actorId: 1,
      metadata: { zone: 'drawn', entered: 2, left: 0, takenFromTerritoryIds: [listed.id] },
    })
  })

  it('records a zone drawn again, and what left it', async () => {
    const territory = await own.territoryOf()
    await own.entranceAt(20, 20)
    await own.entranceAt(80, 80)
    await own.save(territory.id, WEST)

    await own.save(territory.id, rectangle(0, 0, 50, 50))

    expect((await own.lastAudit(territory.id)).metadata).toEqual({
      zone: 'redrawn',
      entered: 0,
      left: 1,
      takenFromTerritoryIds: [],
    })
  })

  it('takes an entrance on the line outside, as a placement would', async () => {
    const territory = await own.territoryOf()
    const onTheLine = await own.entranceAt(100.03, 50)
    await own.save(territory.id, WEST)
    expect(await own.entrancesOf(territory.id)).toEqual([onTheLine])
  })

  it('ignores the zones and the entrances of another congregation on the same ground', async () => {
    const [mine, theirs] = [await own.territoryOf(), await other.territoryOf()]
    const [inside, foreign] = [await own.entranceAt(50, 50), await other.entranceAt(50, 50)]
    await other.save(theirs.id, WEST)

    await own.save(mine.id, WEST)

    expect(await own.entrancesOf(mine.id)).toEqual([inside])
    expect(await other.entrancesOf(theirs.id)).toEqual([foreign])
  })

  it('gives an entrance on a shared side to the older territory, whichever is saved last', async () => {
    const west = await own.territoryOf()
    const east = await own.territoryOf()
    const onTheLine = await own.entranceAt(100, 50)

    await own.save(east.id, EAST)
    expect(await own.entrancesOf(east.id)).toEqual([onTheLine])
    await own.save(west.id, WEST)
    expect(await own.entrancesOf(west.id)).toEqual([onTheLine])
    await own.save(east.id, EAST)

    expect(await own.entrancesOf(west.id)).toEqual([onTheLine])
    expect(await own.entrancesOf(east.id)).toEqual([])
  })

  it('hands an entrance on a shared side to the neighbour when its territory draws back', async () => {
    const west = await own.territoryOf()
    const east = await own.territoryOf()
    const onTheLine = await own.entranceAt(100, 50)
    await own.save(west.id, WEST)
    await own.save(east.id, EAST)

    const moves = await own.save(west.id, rectangle(0, 0, 50, 100))

    expect(moves).toEqual([{ entranceId: onTheLine, from: [west.id], to: east.id }])
    expect(await own.entrancesOf(east.id)).toEqual([onTheLine])
  })

  it('makes a second person drawing over the same ground wait, then refuses', async () => {
    const [one, two] = [await own.territoryOf(), await own.territoryOf()]
    let second: Promise<unknown> = Promise.resolve()

    await withScope(own.congregationId, async tx => {
      await saveTerritoryZone(
        tx,
        { territoryId: one.id, zone: WEST, congregationId: own.congregationId, actorId: 1 },
        PHONE_OFF,
      )
      second = own.save(two.id, WEST).catch(error => error)
      await own.someoneWaits()
    })

    expect(await second).toBeInstanceOf(ZoneOverlapError)
    expect(await own.storedZone(two.id)).toBeNull()
  })

  it('refuses a shape that is no zone', async () => {
    const territory = await own.territoryOf()
    await expect(own.save(territory.id, [at(0, 0), at(100, 100), at(100, 0), at(0, 100)])).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'crosses-itself',
    })
  })

  it('refuses a zone for a type made by entrance', async () => {
    await own.setMode(Classical, 'Entrance')
    const territory = await own.territoryOf()
    await expect(own.save(territory.id, WEST)).rejects.toMatchObject({ message: 'territory_kind_not_by_zone' })
  })

  it('does not find a territory of another congregation', async () => {
    const foreign = await withScope(other.congregationId, tx =>
      tx.territory.create({ data: { number: 'F1', type: Classical, congregationId: other.congregationId } }),
    )
    await expect(own.save(foreign.id, WEST)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
