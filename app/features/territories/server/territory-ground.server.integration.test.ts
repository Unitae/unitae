import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { setSetting } from '~/shared/domain/settings.server'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { EAST, rectangle, WEST, withScope, zoneFixture } from '~/tests/helpers/zone-fixture'
import { createTerritory } from './create-territory.server'
import { ZoneOverlapError } from './territory-zone.server'
import { updateTerritory } from './update-territory.server'

const { Classical } = TerritoryKindKey
let own: Awaited<ReturnType<typeof zoneFixture>>

beforeAll(async () => {
  own = await zoneFixture('save')
})
beforeEach(() => own.clear())
afterAll(() => own?.remove())

const create = (number: string, content: { zone: ZonePoint[] | null } | { entranceIds: number[] }) =>
  withScope(own.congregationId, tx =>
    createTerritory(tx, { number, type: Classical, congregationId: own.congregationId, actorId: 1, ...content }),
  )
const update = (
  id: number,
  content: { number?: string; notes?: string } & ({ zone: ZonePoint[] | null } | { entranceIds: number[] }),
) => withScope(own.congregationId, tx => updateTerritory(tx, id, own.congregationId, 1, { notes: '', ...content }))
const find = (id: number) =>
  withScope(own.congregationId, tx =>
    tx.territory.findUniqueOrThrow({ where: { id }, select: { number: true, notes: true } }),
  )
const countTerritories = () => withScope(own.congregationId, tx => tx.territory.count())

describe('a territory created by zone', () => {
  it('has its zone and the entrances inside, recorded once', async () => {
    const inside = await own.entranceAt(50, 50)
    await own.entranceAt(150, 50)

    const territory = await create('Z-new', { zone: WEST })

    expect(await own.storedZone(territory.id)).toEqual([...WEST, WEST[0]])
    expect(await own.entrancesOf(territory.id)).toEqual([inside])
    expect(await own.auditsOf(territory.id)).toEqual([
      {
        action: 'territory.created',
        actorId: 1,
        metadata: { zone: 'drawn', entered: 1, left: 0, takenFromTerritoryIds: [] },
      },
    ])
  })

  it('leaves no territory and no record behind when its zone overlaps another', async () => {
    const west = await own.territoryOf()
    await own.save(west.id, WEST)
    const recorded = () =>
      withScope(own.congregationId, tx => tx.auditLog.count({ where: { action: 'territory.created' } }))
    await flushPendingAuditWrites()
    const [territories, entries] = [await countTerritories(), await recorded()]

    await expect(create('Z-over', { zone: rectangle(50, 0, 150, 100) })).rejects.toBeInstanceOf(ZoneOverlapError)

    await flushPendingAuditWrites()
    expect([await countTerritories(), await recorded()]).toEqual([territories, entries])
  })

  it('needs its zone', async () => {
    await expect(create('Z-none', { zone: null })).rejects.toMatchObject({ message: 'zone-missing' })
    expect(await countTerritories()).toBe(0)
  })

  it('refuses a list of entrances, and a zone for a type made by entrance', async () => {
    const entrance = await own.entranceAt(50, 50)
    await expect(create('Z-list', { entranceIds: [entrance] })).rejects.toMatchObject({
      message: 'territory_kind_by_zone',
    })
    await own.setMode(Classical, 'Entrance')
    await expect(create('Z-zone', { zone: WEST })).rejects.toMatchObject({ message: 'territory_kind_not_by_zone' })
    expect(await countTerritories()).toBe(0)
  })

  it('waits for the zones before it writes anything', async () => {
    let second: Promise<unknown> = Promise.resolve()
    await withScope(own.congregationId, async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1000010::int, ${own.congregationId}::int)`
      second = create('Z-wait', { zone: WEST })
      await own.someoneWaits()
      // A row written before waiting would hold the congregation's row, which a territory's foreign key locks.
      await tx.$queryRaw`SELECT id FROM "Congregation" WHERE id = ${own.congregationId} FOR UPDATE NOWAIT`
    })
    await second
  })
})

describe('a territory saved by zone', () => {
  it('keeps its list when only its notes or its number change', async () => {
    const territory = await own.territoryOf()
    const listed = await own.entranceAt(500, 50, { territoryIds: [territory.id] })

    await update(territory.id, { number: 'Z-renamed', notes: 'Le samedi', zone: null })

    expect(await find(territory.id)).toEqual({ number: 'Z-renamed', notes: 'Le samedi' })
    expect(await own.entrancesOf(territory.id)).toEqual([listed])
    expect(await own.storedZone(territory.id)).toBeNull()
  })

  it('keeps the zone it has when only its notes change', async () => {
    const territory = await own.territoryOf()
    const inside = await own.entranceAt(50, 50)
    await own.save(territory.id, WEST)

    await update(territory.id, { notes: 'Le samedi', zone: null })

    expect(await own.storedZone(territory.id)).toEqual([...WEST, WEST[0]])
    expect(await own.entrancesOf(territory.id)).toEqual([inside])
    expect((await own.lastAudit(territory.id)).metadata).not.toHaveProperty('zone')
  })

  it('leaves the phone territories what is theirs, once the congregation uses them', async () => {
    await withScope(own.congregationId, tx =>
      setSetting(tx, TerritorySettingKey.TerritoryTypePhoneActive, 'true', own.congregationId),
    )
    const code = (east: number, isOpenEarly: boolean) =>
      own.entranceAt(east, 50, { access: TerritoryAccess.Code, isOpenEarly })
    const open = await code(20, true)
    await code(40, false)
    const drawn = await own.territoryOf()

    await update(drawn.id, { zone: WEST })
    expect(await own.entrancesOf(drawn.id)).toEqual([open])

    await update(drawn.id, { zone: EAST })
    const created = await create('Z-phones', { zone: WEST })
    expect(await own.entrancesOf(created.id)).toEqual([open])
  })

  it('takes its new zone with its new number, in one record', async () => {
    const territory = await own.territoryOf()
    const listed = await own.territoryOf()
    const taken = await own.entranceAt(50, 50, { territoryIds: [listed.id] })

    await update(territory.id, { number: 'Z-both', zone: WEST })

    expect(await own.entrancesOf(territory.id)).toEqual([taken])
    expect(await own.auditsOf(territory.id)).toEqual([
      {
        action: 'territory.updated',
        actorId: 1,
        metadata: {
          number: { from: territory.number, to: 'Z-both' },
          zone: 'drawn',
          entered: 1,
          left: 0,
          takenFromTerritoryIds: [listed.id],
        },
      },
    ])
  })

  it('records a zone drawn again, and what left it', async () => {
    const territory = await own.territoryOf()
    await own.entranceAt(20, 20)
    await own.entranceAt(80, 80)
    await own.save(territory.id, WEST)

    await update(territory.id, { zone: rectangle(0, 0, 50, 50) })

    expect((await own.lastAudit(territory.id)).metadata).toEqual({
      zone: 'redrawn',
      entered: 0,
      left: 1,
      takenFromTerritoryIds: [],
    })
  })

  it('changes nothing at all when the zone is refused', async () => {
    const [west, next] = [await own.territoryOf(), await own.territoryOf()]
    await own.save(west.id, WEST)

    await expect(update(next.id, { number: 'Z-no', notes: 'non', zone: WEST })).rejects.toBeInstanceOf(ZoneOverlapError)

    expect(await find(next.id)).toEqual({ number: next.number, notes: '' })
    expect(await own.auditsOf(next.id)).toEqual([])
  })

  it('refuses a list of entrances from a page opened before the type changed, and keeps the zone', async () => {
    const territory = await own.territoryOf()
    const inside = await own.entranceAt(50, 50)
    await own.save(territory.id, WEST)

    await expect(update(territory.id, { entranceIds: [] })).rejects.toMatchObject({ message: 'territory_kind_by_zone' })

    expect(await own.entrancesOf(territory.id)).toEqual([inside])
  })

  it('refuses a zone, even left as it was, for a type back by entrance', async () => {
    const territory = await own.territoryOf()
    await own.setMode(Classical, 'Entrance')
    await expect(update(territory.id, { zone: null })).rejects.toMatchObject({ message: 'territory_kind_not_by_zone' })
    await expect(update(territory.id, { zone: EAST })).rejects.toMatchObject({ message: 'territory_kind_not_by_zone' })
  })
})
