import JsZip from 'jszip'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { HOSTEL, kindIdOf, MARKET } from '~/tests/helpers/territory-kinds'
import { WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { EntityIdMap } from './data-transfer.type'
import { territorySteps } from './export-congregation-territories.server'
import { importBuildingEntrances } from './import-buildings.server'
import {
  importTerritories,
  importTerritoryKindAllowedRoles,
  listTypesChanged,
  listZonesLost,
} from './import-territories.server'
import { importTerritoryKinds } from './import-territory-kinds.server'
import { writeNdjsonFile } from './ndjson-archive'

type Fixture = Awaited<ReturnType<typeof zoneFixture>>
let source: Fixture
/** A congregation that only has the built-in types. */
let target: Fixture

beforeAll(async () => {
  source = await zoneFixture('kinds-source')
  target = await zoneFixture('kinds-target')
})
beforeEach(async () => {
  await source.clear()
  await target.clear()
  await withScope(target.congregationId, tx => tx.territoryKind.deleteMany({ where: { isBuiltIn: false } }))
})
afterAll(async () => {
  await source?.remove()
  await target?.remove()
})

function archive(files: Record<string, object[]>) {
  const zip = new JsZip()
  for (const [name, rows] of Object.entries(files)) writeNdjsonFile(zip, name, rows)
  return zip
}

/** The archive of the source, as the export writes it. */
async function exported() {
  const files: Record<string, object[]> = {}
  await withScope(source.congregationId, async tx => {
    for (const step of territorySteps(tx as unknown as TransactionClient)) {
      if (['territories', 'territory-kinds', 'building-entrances'].includes(step.name)) {
        files[step.name] = (await step.export()) as object[]
      }
    }
  })
  return archive(files)
}

/** The types, the territories and the entrances, in the order the import job runs them. */
const restore = (zip: JsZip) =>
  withScope(target.congregationId, async tx => {
    const idMap = new EntityIdMap()
    const kinds = await importTerritoryKinds(zip, tx, idMap, target)
    await importTerritories(zip, tx, idMap, target.congregationId, kinds)
    await importBuildingEntrances(zip, tx, idMap, target.congregationId, kinds)
  })

const addHere = (kind: { key: string; name: string | null; letter: string }) =>
  withScope(target.congregationId, tx =>
    tx.territoryKind.create({
      data: { isBuiltIn: false, isSurveyed: true, ...kind, congregationId: target.congregationId },
    }),
  )

const kindsHere = () =>
  withScope(target.congregationId, tx =>
    tx.territoryKind.findMany({ where: { isBuiltIn: false }, orderBy: { letter: 'asc' } }),
  )
const daysHere = async () => {
  const kinds = await withScope(target.congregationId, tx => tx.territoryKind.findMany())
  return Object.fromEntries(kinds.map(({ key, durationDays }) => [key, durationDays]))
}

describe('an archive with types of its own', () => {
  it('brings each one with everything set on it, its territories and its entrances', async () => {
    await source.territoryOf(HOSTEL.key)
    await source.territoryOf(MARKET.key)
    await source.entranceAt(50, 50, { own: HOSTEL.key })
    await source.entranceAt(60, 50)

    await restore(await exported())

    expect(await kindsHere()).toMatchObject([{ ...HOSTEL, mode: 'Zone' }, MARKET])
    const [territories, entrances] = await withScope(target.congregationId, async tx => [
      await tx.territory.findMany({ orderBy: { id: 'asc' }, select: { kind: { select: { key: true } } } }),
      await tx.buildingEntrance.findMany({
        orderBy: { id: 'asc' },
        select: { kind: true, territoryKind: { select: { key: true } } },
      }),
    ])
    expect(territories).toEqual([{ kind: { key: HOSTEL.key } }, { kind: { key: MARKET.key } }])
    expect(entrances.map(entrance => entrance.territoryKind?.key ?? entrance.kind)).toEqual([HOSTEL.key, 'Residential'])
  })

  it('imported twice, changes nothing the second time', async () => {
    await source.territoryOf(HOSTEL.key)
    const zip = await exported()
    await restore(zip)
    const plain = async () => (await kindsHere()).map(({ updatedAt: _, ...kind }) => kind)
    const once = await plain()

    await restore(zip)

    expect(await plain()).toEqual(once)
    expect(await withScope(target.congregationId, tx => tx.territory.count())).toBe(1)
  })

  it('goes into the type of the same name here, which keeps its letter', async () => {
    const here = await addHere({ key: 'another-key', name: 'foyers', letter: 'Z' })
    await source.territoryOf(HOSTEL.key)

    await restore(await exported())

    const hostels = (await kindsHere()).filter(kind => kind.name === HOSTEL.name)
    expect(hostels).toMatchObject([{ id: here.id, key: 'another-key', letter: 'Z', durationDays: HOSTEL.durationDays }])
    expect(await withScope(target.congregationId, tx => tx.territory.count({ where: { kindId: here.id } }))).toBe(1)
  })

  it('keeps its name here when another type has taken the one of the archive', async () => {
    const zip = await exported()
    await addHere({ key: HOSTEL.key, name: 'Résidences', letter: 'R' })
    await addHere({ key: 'new-hostels', name: 'FOYERS', letter: 'N' })

    await restore(zip)

    const names = (await kindsHere()).map(({ key, name }) => [key, name])
    expect(names).toContainEqual([HOSTEL.key, 'Résidences'])
    expect(names).toContainEqual(['new-hostels', 'FOYERS'])
  })

  it('names the territories here it gives another type, and takes their former entrances off them', async () => {
    const farms = await addHere({ key: 'farms', name: 'Fermes', letter: HOSTEL.letter })
    const { number } = await source.territoryOf(HOSTEL.key)
    const zip = await exported()
    const here = await target.territoryOf(farms.key)
    await target.entranceAt(50, 50, { own: farms.key, territoryIds: [here.id] })
    await withScope(target.congregationId, tx => tx.territory.update({ where: { id: here.id }, data: { number } }))
    const changed = () => withScope(target.congregationId, tx => listTypesChanged(zip, tx, target.congregationId))
    expect(await changed()).toEqual([number])

    await restore(zip)

    expect(await target.entrancesOf(here.id)).toEqual([])
    expect(await changed()).toEqual([])
  })

  it('records a type it makes another way', async () => {
    const here = await addHere({ key: HOSTEL.key, name: HOSTEL.name, letter: HOSTEL.letter })
    await restore(await exported())

    const entries = await withScope(target.congregationId, tx =>
      tx.auditLog.findMany({ where: { congregationId: target.congregationId, entityId: here.id } }),
    )
    expect(entries.map(({ action, metadata }) => [action, JSON.parse(metadata ?? '{}')])).toEqual([
      ['territory_kind.mode.changed', { key: HOSTEL.key, mode: { from: 'Entrance', to: 'Zone' } }],
    ])
  })

  it.each([
    ['one that arrives', null],
    ['one of the same name under another key', 'another-key'],
  ])('reserves for the same roles %s', async (_, key) => {
    if (key != null) await addHere({ key, name: HOSTEL.name, letter: 'Z' })
    const zip = await exported()
    const archived = await withScope(source.congregationId, tx => kindIdOf(tx, source.congregationId, HOSTEL.key))
    writeNdjsonFile(zip, 'territory-kind-allowed-roles', [{ kindId: archived, roleId: 900 }])

    const { congregationId } = target
    const reserved = await withScope(congregationId, async tx => {
      const idMap = new EntityIdMap()
      const role = await tx.role.create({ data: { key: `reserved-${key}`, name: 'Role', congregationId } })
      idMap.set('roles', 900, role.id)
      await importTerritoryKinds(zip, tx, idMap, target)
      await importTerritoryKindAllowedRoles(zip, tx, idMap, congregationId)
      const rows = await tx.territoryKindAllowedRole.findMany({
        where: { congregationId },
        select: { roleId: true, kind: { select: { name: true } } },
      })
      await tx.role.delete({ where: { id: role.id } })
      return rows.map(row => [row.kind.name, row.roleId === role.id])
    })
    expect(reserved).toEqual([[HOSTEL.name, true]])
  })

  it('takes a letter close to its own when another type has it here', async () => {
    await addHere({ key: 'farms', name: 'Fermes', letter: HOSTEL.letter })

    await restore(await exported())

    const hostel = (await kindsHere()).find(({ key }) => key === HOSTEL.key)
    expect(hostel?.letter).toBe('FO')
  })

  it('still surveys an entrance found here, though the archive says the type has none', async () => {
    await addHere({ key: MARKET.key, name: MARKET.name, letter: MARKET.letter })

    await restore(await exported())

    expect((await kindsHere()).find(({ key }) => key === MARKET.key)?.isSurveyed).toBe(true)
  })

  it('tells which zones will be left out by the type each has here', async () => {
    const here = await addHere({ key: 'another-key', name: HOSTEL.name, letter: 'Z' })
    const territory = await source.territoryOf(HOSTEL.key)
    await source.save(territory.id, WEST)
    const zip = await exported()
    const same = await withScope(target.congregationId, tx =>
      tx.territory.create({
        data: { number: 'mine', kindId: here.id, zone: [...WEST, WEST[0]], congregationId: target.congregationId },
      }),
    )

    const lost = () => withScope(target.congregationId, tx => listZonesLost(zip, tx, target.congregationId))
    expect(await lost()).toEqual({ leftOut: [territory.number], erased: [] })

    // The same zone in another type overlaps nothing.
    const kindId = await withScope(target.congregationId, tx => kindIdOf(tx, target.congregationId))
    await withScope(target.congregationId, tx => tx.territory.update({ where: { id: same.id }, data: { kindId } }))
    expect(await lost()).toEqual({ leftOut: [], erased: [] })
  })
})

// Up to 2.51: five types, no letter nor duration, the durations in the settings, entrances of five fixed kinds.
describe('an archive from before types could be created', () => {
  const FIVE = ['Classical', 'Univ', 'Commerces', 'Phone', 'Hotel'].map((key, index) => ({
    id: index + 1,
    key,
    name: null,
    isBuiltIn: true,
    mode: 'Entrance',
  }))
  const entrance = (id: number, kind: string) => ({ id, kind, shopKind: '', notes: '' })
  const territory = (id: number, type: string) => ({ id, number: `T${id}`, type, notes: '' })

  it('keeps the types something uses, as the congregation’s own, with the letters they had', async () => {
    await restore(
      archive({
        'territory-kinds': FIVE,
        territories: [territory(1, 'Hotel'), territory(2, 'Classical')],
        'building-entrances': [entrance(1, 'Campus'), entrance(2, 'Laundromat'), entrance(3, 'Commerce')],
      }),
    )

    const own = { name: null, isBuiltIn: false, isSurveyed: true }
    expect(await kindsHere()).toMatchObject([
      { key: 'Hotel', letter: 'H', ...own },
      { key: 'Laundromat', letter: 'L', ...own },
      { key: 'Univ', letter: 'U', ...own },
    ])
  })

  it('leaves out the hotels and universities nothing uses', async () => {
    await restore(archive({ 'territory-kinds': FIVE, territories: [territory(1, 'Phone')] }))
    expect(await kindsHere()).toEqual([])
  })

  it('takes the durations from its settings, months for the oldest', async () => {
    const territories = [territory(1, 'Hotel')]
    await restore(
      archive({
        'territory-kinds': FIVE,
        territories,
        settings: [
          { key: 'attribution-default-duration-days', value: '100' },
          { key: 'attribution-default-duration-months', value: '6' },
          { key: 'attribution-phone-duration-days', value: '21' },
        ],
      }),
    )
    expect(await daysHere()).toMatchObject({ Classical: 100, Hotel: 100, Phone: 21, Commerces: 120 })

    await restore(archive({ territories, settings: [{ key: 'attribution-default-duration-months', value: '3' }] }))
    expect(await daysHere()).toMatchObject({ Classical: 90, Hotel: 90, Phone: 21 })
  })

  it('restores territories even when it lists no type', async () => {
    await restore(archive({ territories: [territory(1, 'Classical'), territory(2, 'Univ')] }))

    const kinds = await withScope(target.congregationId, tx =>
      tx.territory.findMany({ orderBy: { number: 'asc' }, select: { kind: { select: { key: true } } } }),
    )
    expect(kinds.map(({ kind }) => kind.key)).toEqual(['Classical', 'Univ'])
  })
})

it('ignores a letter, a mode or a duration that can’t be', async () => {
  await restore(
    archive({
      'territory-kinds': [
        { id: 1, key: 'odd', name: 'Gares', isBuiltIn: false, letter: 'g1', mode: 'Other', durationDays: -3 },
      ],
    }),
  )
  expect(await kindsHere()).toMatchObject([{ name: 'Gares', letter: 'X', mode: 'Entrance', durationDays: 120 }])
})
