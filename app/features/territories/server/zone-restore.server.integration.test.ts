import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { EAST, rectangle, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { type ArchivedTerritory, planZoneRestore } from './zone-restore.server'

const { Classical, Phone } = TerritoryKindKey
const closed = (zone: typeof WEST) => [...zone, zone[0]]
/** Over both WEST and EAST. */
const MIDDLE = rectangle(50, 0, 150, 100)

let own: Awaited<ReturnType<typeof zoneFixture>>

beforeAll(async () => {
  own = await zoneFixture('restore')
})
beforeEach(() => own.clear())
afterAll(() => own?.remove())

async function drawn(zone: typeof WEST, type: TerritoryKindKey = Classical) {
  const territory = await own.territoryOf(type)
  await own.save(territory.id, zone)
  return territory.number
}
const archived = (number: string, zone?: unknown, type: TerritoryKindKey = Classical) => ({ number, type, zone })
async function plan(...records: ArchivedTerritory[]) {
  const { zones, leftOut, erased } = await withScope(own.congregationId, tx =>
    planZoneRestore(tx, own.congregationId, records),
  )
  return { zones: Object.fromEntries(zones), leftOut, erased }
}

it('restores the zones of an archive, side by side', async () => {
  expect(await plan(archived('A', closed(WEST)), archived('B', closed(EAST)))).toEqual({
    zones: { A: closed(WEST), B: closed(EAST) },
    leftOut: [],
    erased: [],
  })
})

it('replaces the zone here, even when two territories exchanged theirs', async () => {
  const [one, two] = [await drawn(WEST), await drawn(EAST)]

  expect(await plan(archived(one, EAST), archived(two, WEST))).toEqual({
    zones: { [one]: closed(EAST), [two]: closed(WEST) },
    leftOut: [],
    erased: [],
  })
})

it.each([
  ['an archive made before zones existed', undefined],
  ['a territory that had none', null],
])('keeps the zone here for %s', async (_, zone) => {
  const number = await drawn(WEST)
  expect(await plan(archived(number, zone))).toEqual({ zones: { [number]: closed(WEST) }, leftOut: [], erased: [] })
})

it('leaves out a zone over that of a territory the archive doesn’t have, and keeps the one here', async () => {
  await drawn(EAST)
  const number = await drawn(WEST)

  expect(await plan(archived(number, MIDDLE), archived('new', MIDDLE))).toEqual({
    zones: { [number]: closed(WEST), new: null },
    leftOut: [number, 'new'],
    erased: [],
  })
})

it('drops a zone here whose ground the archive gives to another territory', async () => {
  const number = await drawn(WEST)
  expect(await plan(archived(number, null), archived('new', MIDDLE))).toEqual({
    zones: { [number]: null, new: closed(MIDDLE) },
    leftOut: [],
    erased: [number],
  })
})

it('compares zones of one type only, and drops the zone of a territory that changes type', async () => {
  await drawn(WEST, Phone)
  const moved = await drawn(WEST)

  expect(await plan(archived('new', WEST), archived(moved, undefined, Phone))).toEqual({
    zones: { new: closed(WEST), [moved]: null },
    leftOut: [],
    erased: [moved],
  })
})

it.each([
  ['two zones over each other', [archived('A', WEST), archived('B', MIDDLE)], ['B']],
  ['a line', [archived('A', WEST.slice(0, 2))], ['A']],
  ['something that is no zone', [archived('A', 'x'), archived('B', [{ lat: '1' }])], ['A', 'B']],
])('leaves out %s', async (_, records, leftOut) => {
  expect((await plan(...records)).leftOut).toEqual(leftOut)
})
