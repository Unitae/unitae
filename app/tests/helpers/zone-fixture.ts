import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '~/database/generated/client'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryAccess } from '~/features/territories/model/territory-access.type'
import { type KindKey, TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { saveTerritoryZone } from '~/features/territories/server/territory-zone.server'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { HOSTEL, kindIdOf, MARKET } from './territory-kinds'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

export function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const { Classical } = TerritoryKindKey
export const PHONE_OFF = { phoneTypeActive: false }
export const PHONE_ON = { phoneTypeActive: true }

// Metres east and north of a point of Lyon.
export const at = (east: number, north: number) => ({ lat: 45.76 + north / 111_320, lng: 4.84 + east / 77_660 })
export const rectangle = (west: number, south: number, east: number, north: number) => [
  at(west, south),
  at(east, south),
  at(east, north),
  at(west, north),
]
export const WEST = rectangle(0, 0, 100, 100)
export const EAST = rectangle(100, 0, 200, 100)

interface EntranceOptions {
  kind?: EntranceKind
  /** The entrance of a type of the congregation, by the type's key, rather than homes or businesses. */
  own?: KindKey
  territoryIds?: number[]
  surveyed?: boolean
  active?: boolean
  placed?: boolean
  access?: TerritoryAccess | null
  isOpenEarly?: boolean
  phones?: number
}

/**
 * A congregation where every type of territory is made by zone, two of its own included (`HOSTEL`, `MARKET`), with
 * helpers to put entrances and territories on its map. `clear` empties the map, clears the settings and makes every type by zone again.
 */
export async function zoneFixture(name: string) {
  const stamp = `${name}-${Date.now()}`
  const { id: congregationId } = await testDb.congregation.create({
    data: { name: `Zones ${stamp}`, slug: `zones-${stamp}`, active: true },
  })
  await withScope(congregationId, tx =>
    tx.territoryKind.createMany({
      data: [
        { key: TerritoryKindKey.Classical, letter: 'D', isBuiltIn: true },
        { key: TerritoryKindKey.Phone, letter: 'P', isBuiltIn: true, durationDays: 14 },
        { key: TerritoryKindKey.Commerces, letter: 'C', isBuiltIn: true },
        HOSTEL,
        MARKET,
      ].map(kind => ({ ...kind, mode: 'Zone' as const, congregationId })),
    }),
  )
  let count = 0

  function entranceAt(east: number, north: number, options: EntranceOptions = {}) {
    const { lat, lng } = at(east, north)
    const position = options.placed === false ? {} : { latitude: lat, longitude: lng }
    count += 1
    return withScope(congregationId, async tx => {
      const building = await tx.building.create({
        data: {
          number: String(count),
          street: 'Rue des Lilas',
          zip: '69001',
          active: options.active ?? true,
          prospectionDate: options.surveyed === false ? null : new Date('2026-05-01'),
          congregationId,
          ...position,
        },
      })
      const entrance = await tx.buildingEntrance.create({
        data: {
          ...(options.own != null
            ? { territoryKindId: await kindIdOf(tx, congregationId, options.own) }
            : { kind: options.kind ?? EntranceKind.Residential }),
          access: options.access === undefined ? TerritoryAccess.Intercom : options.access,
          isOpenEarly: options.isOpenEarly,
          homes: 5,
          phones: options.phones,
          congregationId,
          buildings: { connect: { id: building.id } },
          territories: { connect: (options.territoryIds ?? []).map(id => ({ id })) },
          ...position,
        },
      })
      // As a survey leaves it: the building's own figures, that the entrance's totals add up.
      if (entrance.kind === EntranceKind.Residential) {
        await tx.buildingResidentialData.create({
          data: { buildingId: building.id, entranceId: entrance.id, homes: 5, phones: options.phones, congregationId },
        })
      }
      return entrance.id
    })
  }

  async function territoryOf(key: KindKey = Classical) {
    count += 1
    const number = `Z${count}`
    const territory = await withScope(congregationId, async tx =>
      tx.territory.create({ data: { number, kindId: await kindIdOf(tx, congregationId, key), congregationId } }),
    )
    return territory
  }

  const save = (
    territoryId: number,
    zone: { lat: number; lng: number }[],
    ctx: { phoneTypeActive: boolean } = PHONE_OFF,
  ) =>
    withScope(congregationId, async tx => {
      return (await saveTerritoryZone(tx, { territoryId, zone, congregationId }, ctx)).moves
    })

  async function entrancesOf(territoryId: number) {
    const rows = await withScope(congregationId, tx =>
      tx.buildingEntrance.findMany({
        where: { territories: { some: { id: territoryId } } },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    )
    return rows.map(row => row.id)
  }

  const storedZone = async (id: number) =>
    (await withScope(congregationId, tx => tx.territory.findUniqueOrThrow({ where: { id } }))).zone

  const setMode = (key: KindKey, mode: 'Entrance' | 'Zone') =>
    withScope(congregationId, tx => tx.territoryKind.updateMany({ where: { key, congregationId }, data: { mode } }))

  /** The buildings of an entrance, the oldest first. */
  async function buildingsOf(entranceId: number) {
    const rows = await withScope(congregationId, tx =>
      tx.building.findMany({
        where: { entrances: { some: { id: entranceId } } },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    )
    return rows.map(row => row.id)
  }

  /** What was recorded on a territory, the oldest first. */
  async function auditsOf(territoryId: number) {
    await flushPendingAuditWrites()
    const entries = await testDb.auditLog.findMany({
      where: { congregationId, entityType: 'Territory', entityId: territoryId },
      orderBy: { id: 'asc' },
    })
    return entries.map(({ action, actorId, metadata }) => ({ action, actorId, metadata: JSON.parse(metadata ?? '{}') }))
  }

  async function lastAudit(territoryId: number) {
    const entry = (await auditsOf(territoryId)).at(-1)
    if (entry == null) throw new Error(`nothing was recorded on territory ${territoryId}`)
    return entry
  }

  /** Resolves once a transaction is waiting for this congregation's zones, so that a test never passes by being slow. */
  async function someoneWaits() {
    for (let attempt = 0; attempt < 150; attempt++) {
      const [{ waiting }] = await testDb.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted AND objid::bigint = ${congregationId}`
      if (waiting > 0) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error('nobody waited for the zones of this congregation')
  }

  async function clear() {
    await withScope(congregationId, async tx => {
      await tx.buildingEntrance.deleteMany({ where: { congregationId } })
      await tx.building.deleteMany({ where: { congregationId } })
      await tx.territory.deleteMany({ where: { congregationId } })
      await tx.setting.deleteMany({ where: { congregationId } })
      await tx.territoryKind.updateMany({ where: { congregationId }, data: { mode: 'Zone' } })
      await tx.territoryKind.updateMany({ where: { congregationId, key: MARKET.key }, data: { isSurveyed: false } })
    })
  }

  async function remove() {
    await flushPendingAuditWrites()
    await clear()
    await withScope(congregationId, tx => tx.territoryKind.deleteMany({ where: { congregationId } }))
    await testDb.auditLog.deleteMany({ where: { congregationId } })
    await testDb.congregation.deleteMany({ where: { id: congregationId } })
  }

  return {
    congregationId,
    entranceAt,
    territoryOf,
    save,
    entrancesOf,
    buildingsOf,
    storedZone,
    setMode,
    auditsOf,
    lastAudit,
    someoneWaits,
    clear,
    remove,
  }
}
