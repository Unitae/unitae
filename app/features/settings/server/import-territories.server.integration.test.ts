import JsZip from 'jszip'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { EntityIdMap } from './data-transfer.type'
import { importTerritories } from './import-territories.server'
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
