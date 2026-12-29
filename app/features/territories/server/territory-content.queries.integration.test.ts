import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { formatLocalDate } from '~/shared/utils/date.server'
import { kindIdOf } from '~/tests/helpers/territory-kinds'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const ts = Date.now()
let congId: number
let otherCongId: number
let classicalTerritoryId: number
let commerceTerritoryId: number
let otherCongTerritoryId: number

const { getTerritoryContent } = await import('./territory-content.queries')

const DUE = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Content ${ts}`, slug: `content-${ts}`, active: true },
  })
  congId = cong.id

  const otherCong = await testDb.congregation.create({
    data: { name: `Content Other ${ts}`, slug: `content-other-${ts}`, active: true },
  })
  otherCongId = otherCong.id

  await withScope(congId, async tx => {
    const classical = await tx.territory.create({
      data: { number: `C-${ts}`, kindId: await kindIdOf(tx, congId), congregationId: congId },
    })
    classicalTerritoryId = classical.id
    const commerce = await tx.territory.create({
      data: {
        number: `S-${ts}`,
        kindId: await kindIdOf(tx, congId, TerritoryKindKey.Commerces),
        congregationId: congId,
      },
    })
    commerceTerritoryId = commerce.id

    for (const [i, homes] of [5, 0, null].entries()) {
      const b = await tx.building.create({
        data: {
          number: `${i + 1}`,
          street: 'Rue Content',
          zip: '75001',
          active: true,
          congregationId: congId,
        },
      })
      await tx.buildingEntrance.create({
        data: {
          kind: EntranceKind.Residential,
          homes,
          congregationId: congId,
          buildings: { connect: { id: b.id } },
          territories: { connect: { id: classicalTerritoryId } },
        },
      })
    }

    const holder = await tx.member.create({
      data: { firstname: 'Pascal', lastname: 'Durand', isPublisher: true, congregationId: congId },
    })
    // Returned once, then taken out again: only the open attribution names who has it.
    await tx.attribution.create({
      data: {
        publisherId: holder.id,
        territoryId: classicalTerritoryId,
        startDate: new Date('2026-01-10'),
        endDate: new Date('2026-03-01'),
        lateDate: new Date('2026-05-10'),
        congregationId: congId,
      },
    })
    await tx.attribution.create({
      data: {
        publisherId: holder.id,
        territoryId: classicalTerritoryId,
        lateDate: DUE,
        congregationId: congId,
      },
    })

    for (let i = 0; i < 3; i++) {
      const b = await tx.building.create({
        data: {
          number: `c${i + 1}`,
          street: 'Rue Commerce',
          zip: '75002',
          active: true,
          congregationId: congId,
        },
      })
      await tx.buildingEntrance.create({
        data: {
          kind: EntranceKind.Commerce,
          shopKind: 'food',
          congregationId: congId,
          buildings: { connect: { id: b.id } },
          territories: { connect: { id: commerceTerritoryId } },
        },
      })
    }
  })

  await withScope(otherCongId, async tx => {
    const foreign = await tx.territory.create({
      data: { number: `O-${ts}`, kindId: await kindIdOf(tx, otherCongId), congregationId: otherCongId },
    })
    otherCongTerritoryId = foreign.id
    const b = await tx.building.create({
      data: {
        number: '1',
        street: 'Rue Other',
        zip: '69001',
        active: true,
        congregationId: otherCongId,
      },
    })
    await tx.buildingEntrance.create({
      data: {
        kind: EntranceKind.Residential,
        homes: 99,
        congregationId: otherCongId,
        buildings: { connect: { id: b.id } },
        territories: { connect: { id: otherCongTerritoryId } },
      },
    })
  })
})

afterAll(async () => {
  for (const cid of [congId, otherCongId]) {
    if (cid == null) continue
    await withScope(cid, async tx => {
      await tx.attribution.deleteMany({})
      await tx.member.deleteMany({})
      await tx.buildingAccess.deleteMany({})
      await tx.buildingResidentialData.deleteMany({})
      await tx.buildingEntrance.deleteMany({})
      await tx.building.deleteMany({})
      await tx.territory.deleteMany({})
    })
    // Drain fire-and-forget audit writes so the deleteMany below clears them all,
    // otherwise an in-flight write can land after cleanup and break the congregation FK.
    await flushPendingAuditWrites()
    await testDb.auditLog.deleteMany({ where: { congregationId: cid } })
  }
  await testDb.congregation.deleteMany({ where: { id: { in: [congId, otherCongId] } } })
  await testDb.$disconnect()
})

describe('getTerritoryContent', () => {
  it('aggregates residential homes for a Classical territory (nulls treated as 0)', async () => {
    const result = await withScope(congId, tx => getTerritoryContent(tx as never, classicalTerritoryId, congId))
    expect(result).not.toBeNull()
    expect(result?.kind).toBe(TerritoryKindKey.Classical)
    expect(result?.entranceCount).toBe(3)
    expect(result?.homes).toBe(5)
    expect(result?.quantity).toBe(5)
  })

  it('counts entrances for a Commerces territory', async () => {
    const result = await withScope(congId, tx => getTerritoryContent(tx as never, commerceTerritoryId, congId))
    expect(result?.entranceCount).toBe(3)
    expect(result?.quantity).toBe(3)
    expect(result?.kind).toBe(TerritoryKindKey.Commerces)
  })

  it('returns null when the territory does not exist', async () => {
    const result = await withScope(congId, tx => getTerritoryContent(tx as never, 999_999_999, congId))
    expect(result).toBeNull()
  })

  it('returns null when the requested territory belongs to another congregation (RLS)', async () => {
    const result = await withScope(congId, tx => getTerritoryContent(tx as never, otherCongTerritoryId, otherCongId))
    expect(result).toBeNull()
  })

  it('names who holds the territory when asked', async () => {
    const result = await withScope(congId, tx =>
      getTerritoryContent(tx as never, classicalTerritoryId, congId, { withHolder: true }),
    )
    expect(result?.holder).toEqual({
      firstname: 'Pascal',
      lastname: 'Durand',
      anonymized: false,
      due: formatLocalDate(DUE),
    })
  })

  it('leaves the holder out unless asked: it is attribution data', async () => {
    const result = await withScope(congId, tx => getTerritoryContent(tx as never, classicalTerritoryId, congId))
    expect(result?.holder).toBeNull()
  })

  it('has no holder for a territory nobody has', async () => {
    const result = await withScope(congId, tx =>
      getTerritoryContent(tx as never, commerceTerritoryId, congId, { withHolder: true }),
    )
    expect(result?.holder).toBeNull()
  })
})
