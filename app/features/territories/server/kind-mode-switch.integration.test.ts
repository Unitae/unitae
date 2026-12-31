import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerritoryKindMode } from '~/database/generated/client'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EAST, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'

const baseMap = vi.hoisted(() => ({ present: true }))
vi.mock('~/shared/infra/map-tiles.server', () => ({ getMapTiles: () => (baseMap.present ? {} : null) }))

const { lockKindsMadeByZone } = await import('./zone-membership.server')
const { NoBaseMapError, updateBuiltInKind } = await import('./save-territory-kind.server')

const { Classical, Phone, Commerces } = TerritoryKindKey
const ACTOR = 7
type Modes = Partial<Record<TerritoryKindKey, TerritoryKindMode>>

let own: Awaited<ReturnType<typeof zoneFixture>>

/** Saves each type the way its panel does, one after the other. */
async function saveIn(tx: TransactionClient, modes: Modes, isActive?: boolean) {
  for (const key of Object.keys(modes) as TerritoryKindKey[]) {
    const rules = { mode: modes[key] ?? 'Entrance', durationDays: 120, allowedRoleIds: [], isActive }
    await updateBuiltInKind(tx, { congregationId: own.congregationId, actorId: ACTOR }, key, rules)
  }
}
const saveModes = (modes: Modes, isActive?: boolean) => withScope(own.congregationId, tx => saveIn(tx, modes, isActive))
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

  it('places the entrances by whether the Phone type is on', async () => {
    await own.setMode(Classical, 'Zone')
    const west = await own.territoryOf()
    await own.save(west.id, WEST)
    await saveModes({ [Classical]: 'Entrance' })
    const coded = await own.entranceAt(50, 50, { access: TerritoryAccess.Code, isOpenEarly: false })

    await saveModes({ [Phone]: 'Zone' }, true)
    await saveModes({ [Classical]: 'Zone' })
    expect(await own.entrancesOf(west.id)).toEqual([])

    await saveModes({ [Phone]: 'Zone' }, false)
    expect(await own.entrancesOf(west.id)).toEqual([coded])
  })

  it('is refused without a base map, and saves nothing', async () => {
    baseMap.present = false

    await expect(saveModes({ [Classical]: 'Zone' })).rejects.toThrow(NoBaseMapError)

    expect(await modeOf(Classical)).toBe('Entrance')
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

const everyTypeByEntrance = () =>
  withScope(own.congregationId, tx => tx.territoryKind.updateMany({ data: { mode: 'Entrance', isSurveyed: true } }))

describe('while someone else is writing', () => {
  it('a change of mode waits for the building being saved', async () => {
    await everyTypeByEntrance()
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
    await everyTypeByEntrance()
    let kinds: Promise<unknown> = Promise.resolve()

    await withScope(own.congregationId, async tx => {
      await saveIn(tx, { [Phone]: 'Zone' })
      kinds = withScope(own.congregationId, other => lockKindsMadeByZone(other, own.congregationId))
      await own.someoneWaits()
    })

    expect(await kinds).toEqual([Phone])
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
