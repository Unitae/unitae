import JsZip from 'jszip'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EAST, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { EntityIdMap } from './data-transfer.type'
import { territorySteps } from './export-congregation-territories.server'
import { importTerritories, listZonesLost, readArchivedModes } from './import-territories.server'
import { writeNdjsonFile } from './ndjson-archive'

let own: Awaited<ReturnType<typeof zoneFixture>>

beforeAll(async () => {
  own = await zoneFixture('import')
})
beforeEach(() => own.clear())
afterAll(() => own?.remove())

function importOne(number: string, type: TerritoryKindKey) {
  const zip = new JsZip()
  writeNdjsonFile(zip, 'territories', [{ id: 1, number, type, notes: 'from the archive' }])
  return withScope(own.congregationId, tx => importTerritories(zip, tx, new EntityIdMap(), own.congregationId))
}

describe('importTerritories over a territory that has a zone', () => {
  it('keeps the zone when the type is the same', async () => {
    const territory = await own.territoryOf(TerritoryKindKey.Classical)
    await own.save(territory.id, WEST)

    await importOne(territory.number, TerritoryKindKey.Classical)

    expect(await own.storedZone(territory.id)).toEqual([...WEST, WEST[0]])
  })

  it('drops the zone when the type changes: it may overlap the zones of the new one', async () => {
    const territory = await own.territoryOf(TerritoryKindKey.Classical)
    await own.save(territory.id, WEST)

    await importOne(territory.number, TerritoryKindKey.Phone)

    expect(await own.storedZone(territory.id)).toBeNull()
  })
})

/** The archive of the congregation's territories, as the export writes it. */
async function exported() {
  const zip = new JsZip()
  await withScope(own.congregationId, async tx => {
    for (const step of territorySteps(tx as unknown as TransactionClient)) {
      if (['territories', 'territory-kinds'].includes(step.name)) {
        writeNdjsonFile(zip, step.name, (await step.export()) as object[])
      }
    }
  })
  return zip
}

describe('an archive with zones', () => {
  it('carries each zone and how each type is made', async () => {
    const [west, listed] = [await own.territoryOf(), await own.territoryOf()]
    await own.save(west.id, WEST)
    await own.setMode(TerritoryKindKey.Phone, 'Entrance')
    const zip = await exported()
    await own.clear()

    await withScope(own.congregationId, tx => importTerritories(zip, tx, new EntityIdMap(), own.congregationId))

    const restored = await withScope(own.congregationId, tx => tx.territory.findMany({ orderBy: { id: 'asc' } }))
    expect(restored.map(({ number, zone }) => [number, zone])).toEqual([
      [west.number, [...WEST, WEST[0]]],
      [listed.number, null],
    ])
    expect(await readArchivedModes(zip)).toMatchObject({ Classical: 'Zone', Phone: 'Entrance' })
  })

  it('names the territories whose zone will be left out, before anything is imported', async () => {
    const territory = await own.territoryOf()
    await own.save(territory.id, WEST)
    const zip = await exported()
    await own.save(territory.id, EAST)
    await withScope(own.congregationId, tx =>
      tx.territory.update({ where: { id: territory.id }, data: { number: 'renamed' } }),
    )
    const lost = () => withScope(own.congregationId, tx => listZonesLost(zip, tx, own.congregationId))

    expect(await lost()).toEqual({ leftOut: [], erased: [] })
    await own.save(territory.id, WEST)
    expect(await lost()).toEqual({ leftOut: [territory.number], erased: [] })
  })

  it('says nothing of the modes when it was made before they existed, nor of a type or mode it can’t know', async () => {
    const zip = new JsZip()
    writeNdjsonFile(zip, 'territory-kinds', [
      { id: 1, key: 'Classical' },
      { id: 2, key: 'Markets', mode: 'Zone' },
      { id: 3, key: 'Phone', mode: 'Other' },
    ])
    expect(await readArchivedModes(zip)).toEqual({})
  })
})
