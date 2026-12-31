import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { type Prisma, PrismaClient } from '~/database/generated/client'

// 20270104090000_territory_types, against DB_URL (the schema owner), rolled back. The backfill is the shipped file's,
// replayed on rows as they were before it. The triggers are the applied database's.
const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 2, connectionTimeoutMillis: 5000 }),
})

afterAll(async () => {
  await testDb.$disconnect()
})

class Rollback extends Error {}
const COMMENT_LINE = /^\s*--.*$/gm

const sql = readFileSync(join(import.meta.dirname, '20270104090000_territory_types/migration.sql'), 'utf8')
const BACKFILL = sql
  .slice(
    sql.lastIndexOf('-- 3. The backfill.'),
    sql.indexOf('ALTER TABLE "TerritoryKind" ALTER COLUMN "letter" SET NOT NULL'),
  )
  .replace(COMMENT_LINE, '')
  .split(';')
  .map(statement => statement.trim())
  .filter(Boolean)

/** Puts the tables back as the migration found them, for this transaction. */
const BEFORE = [
  'ALTER TABLE "TerritoryKind" DISABLE TRIGGER USER',
  'ALTER TABLE "Territory" DISABLE TRIGGER USER',
  'ALTER TABLE "BuildingEntrance" DISABLE TRIGGER USER',
  'ALTER TABLE "TerritoryKind" ALTER COLUMN "letter" DROP NOT NULL',
  'ALTER TABLE "TerritoryKind" DROP CONSTRAINT "TerritoryKind_isSurveyed_check"',
  'ALTER TABLE "BuildingEntrance" DROP CONSTRAINT "BuildingEntrance_kind_check"',
  'ALTER TABLE "Territory" ALTER COLUMN "kindId" DROP NOT NULL',
  // As while the file runs: the types' own trigger exists by the time the backfill creates one.
  'ALTER TABLE "TerritoryKind" ENABLE TRIGGER USER',
]

async function rolledBack<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  let result: { value: T } | null = null
  try {
    await testDb.$transaction(
      async tx => {
        result = { value: await run(tx) }
        throw new Rollback()
      },
      { timeout: 60_000, maxWait: 10_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return (result as unknown as { value: T }).value
}

let stamp = 0
async function congregation(tx: Prisma.TransactionClient): Promise<number> {
  const slug = `territory-types-${process.pid}-${++stamp}`
  return (await tx.congregation.create({ data: { name: slug, slug, active: true } })).id
}

const OLD_KINDS = ['Classical', 'Univ', 'Commerces', 'Phone', 'Hotel']

async function oldKinds(tx: Prisma.TransactionClient, congregationId: number) {
  for (const key of OLD_KINDS) {
    await tx.$executeRaw`INSERT INTO "TerritoryKind" ("key", "congregationId", "updatedAt", "letter") VALUES (${key}, ${congregationId}, now(), NULL)`
  }
  await tx.$executeRaw`UPDATE "TerritoryKind" SET "letter" = NULL, "isBuiltIn" = true, "isSurveyed" = false, "durationDays" = 120 WHERE "congregationId" = ${congregationId}`
}

const oldTerritory = (tx: Prisma.TransactionClient, congregationId: number, number: string, type: string) =>
  tx.$executeRaw`INSERT INTO "Territory" ("number", "type", "congregationId", "updatedAt") VALUES (${number}, ${type}::"TerritoryKindKey", ${congregationId}, now())`

const oldEntrance = (tx: Prisma.TransactionClient, congregationId: number, kind: string) =>
  tx.$executeRaw`INSERT INTO "BuildingEntrance" ("kind", "congregationId", "updatedAt") VALUES (${kind}::"EntranceKind", ${congregationId}, now())`

async function types(tx: Prisma.TransactionClient, congregationId: number) {
  const rows = await tx.territoryKind.findMany({ where: { congregationId } })
  return Object.fromEntries(
    rows.map(({ key, letter, durationDays, isBuiltIn, isSurveyed }) => [
      key,
      { letter, durationDays, isBuiltIn, isSurveyed },
    ]),
  )
}

const typeOfEach = async (tx: Prisma.TransactionClient, congregationId: number) =>
  (await tx.territory.findMany({ where: { congregationId }, include: { kind: true }, orderBy: { number: 'asc' } })).map(
    ({ number, kind }) => `${number} ${kind.key}`,
  )

const typeOfEachEntrance = async (tx: Prisma.TransactionClient, congregationId: number) =>
  (
    await tx.buildingEntrance.findMany({
      where: { congregationId },
      include: { territoryKind: true },
      orderBy: { id: 'asc' },
    })
  ).map(({ territoryKind }) => territoryKind?.key ?? null)

/** One replay for every assertion on the backfill, run twice to show a second run changes nothing. */
const replay = rolledBack(async tx => {
  for (const statement of BEFORE) await tx.$executeRawUnsafe(statement)

  const used = await congregation(tx)
  await oldKinds(tx, used)
  const role = await tx.role.create({ data: { key: `types-${process.pid}`, name: 'Role', congregationId: used } })
  const hotel = await tx.territoryKind.findFirstOrThrow({ where: { key: 'Hotel', congregationId: used } })
  await tx.territoryKindAllowedRole.create({ data: { kindId: hotel.id, roleId: role.id, congregationId: used } })
  const territories = [
    ['A1', 'doors-to-doors'],
    ['A2', 'commerces'],
    ['A3', 'phones'],
    ['A4', 'hotel'],
  ]
  for (const [number, type] of territories) await oldTerritory(tx, used, number, type)
  for (const kind of ['residential', 'commerce', 'hotel', 'campus', 'laundromat']) await oldEntrance(tx, used, kind)
  await tx.setting.createMany({
    data: [
      { key: 'attribution-default-duration-days', value: '90', congregationId: used },
      { key: 'attribution-commerce-duration-days', value: 'soon', congregationId: used },
      { key: 'attribution-phone-duration-days', value: '21', congregationId: used },
    ],
  })

  const unused = await congregation(tx)
  await oldKinds(tx, unused)
  await oldTerritory(tx, unused, 'B1', 'doors-to-doors')
  await tx.setting.create({
    data: { key: 'attribution-default-duration-months', value: '6', congregationId: unused },
  })

  // One created before types had rows of their own, and never seeded since.
  const unseeded = await congregation(tx)
  await oldTerritory(tx, unseeded, 'C1', 'campus')

  const snapshot = async () => ({
    used: await types(tx, used),
    unused: await types(tx, unused),
    unseeded: await types(tx, unseeded),
    territories: [
      ...(await typeOfEach(tx, used)),
      ...(await typeOfEach(tx, unused)),
      ...(await typeOfEach(tx, unseeded)),
    ],
    entrances: await typeOfEachEntrance(tx, used),
    hotelRoles: await tx.territoryKindAllowedRole.count({ where: { kindId: hotel.id } }),
  })
  for (const statement of BACKFILL) await tx.$executeRawUnsafe(statement)
  const once = await snapshot()
  for (const statement of BACKFILL) await tx.$executeRawUnsafe(statement)
  return { once, twice: await snapshot() }
})

describe('territory_types: the backfill', () => {
  it('reads six statements from the shipped file', () => {
    expect(BACKFILL).toHaveLength(6)
  })

  it('gives every territory and every entrance of a type its type', async () => {
    const { once } = await replay
    expect(once.territories).toEqual([
      'A1 Classical',
      'A2 Commerces',
      'A3 Phone',
      'A4 Hotel',
      'B1 Classical',
      'C1 Univ',
    ])
    expect(once.entrances).toEqual([null, null, 'Hotel', 'Univ', 'Laundromat'])
  })

  it('makes hotels, universities and laundromats types of the congregation, with its loan lengths and roles', async () => {
    const { once } = await replay
    const own = { isBuiltIn: false, isSurveyed: true, durationDays: 90 }
    const builtIn = { isBuiltIn: true, isSurveyed: false }
    expect(once.used).toEqual({
      Classical: { ...builtIn, letter: 'D', durationDays: 90 },
      Commerces: { ...builtIn, letter: 'C', durationDays: 120 },
      Phone: { ...builtIn, letter: 'P', durationDays: 21 },
      Hotel: { ...own, letter: 'H' },
      Univ: { ...own, letter: 'U' },
      Laundromat: { ...own, letter: 'L' },
    })
    expect(once.hotelRoles).toBe(1)
  })

  it('removes them where nothing used them, and creates no laundromats', async () => {
    const { once } = await replay
    expect(Object.keys(once.unused).sort()).toEqual(['Classical', 'Commerces', 'Phone'])
    // Six months of the old setting, thirty days each. Phone work never followed it.
    expect(once.unused.Classical.durationDays).toBe(180)
    expect(once.unused.Phone.durationDays).toBe(14)
  })

  it('gives a congregation that had no types the built-in ones, and that of its territory', async () => {
    const { once } = await replay
    const builtIn = { isBuiltIn: true, isSurveyed: false }
    expect(once.unseeded).toEqual({
      Classical: { ...builtIn, letter: 'D', durationDays: 120 },
      Commerces: { ...builtIn, letter: 'C', durationDays: 120 },
      Phone: { ...builtIn, letter: 'P', durationDays: 14 },
      Univ: { letter: 'U', durationDays: 120, isBuiltIn: false, isSurveyed: true },
    })
  })

  it('changes nothing when run again', async () => {
    const { once, twice } = await replay
    expect(twice).toEqual(once)
  })
})

describe('territory_types: the old columns and the new ones stay in step', () => {
  it('gives its type to a territory and an entrance written the old way', async () => {
    const seen = await rolledBack(async tx => {
      const id = await congregation(tx)
      await oldTerritory(tx, id, 'D001', 'hotel')
      await oldEntrance(tx, id, 'hotel')
      await oldEntrance(tx, id, 'residential')
      await tx.$executeRaw`UPDATE "Territory" SET "type" = 'commerces' WHERE "congregationId" = ${id}`
      return {
        territories: await typeOfEach(tx, id),
        entrances: await typeOfEachEntrance(tx, id),
        types: await types(tx, id),
      }
    })
    expect(seen.territories).toEqual(['D001 Commerces'])
    expect(seen.entrances).toEqual(['Hotel', null])
    expect(Object.keys(seen.types).sort()).toEqual(['Commerces', 'Hotel'])
  })

  it('completes the five types the former setup writes', async () => {
    const seen = await rolledBack(async tx => {
      const id = await congregation(tx)
      for (const key of OLD_KINDS) {
        await tx.$executeRaw`INSERT INTO "TerritoryKind" ("key", "congregationId", "updatedAt") VALUES (${key}, ${id}, now())`
      }
      return types(tx, id)
    })
    const [builtIn, own] = [
      { isBuiltIn: true, isSurveyed: false, durationDays: 120 },
      { isBuiltIn: false, isSurveyed: true, durationDays: 120 },
    ]
    expect(seen).toEqual({
      Classical: { ...builtIn, letter: 'D' },
      Commerces: { ...builtIn, letter: 'C' },
      Phone: { ...builtIn, letter: 'P', durationDays: 14 },
      Hotel: { ...own, letter: 'H' },
      Univ: { ...own, letter: 'U' },
    })
  })

  it('follows an entrance whose kind is changed the old way, and a territory whose type is changed the new way', async () => {
    const seen = await rolledBack(async tx => {
      const id = await congregation(tx)
      await oldEntrance(tx, id, 'residential')
      const steps = []
      for (const kind of ['hotel', 'residential']) {
        await tx.$executeRaw`UPDATE "BuildingEntrance" SET "kind" = ${kind}::"EntranceKind" WHERE "congregationId" = ${id}`
        steps.push(...(await typeOfEachEntrance(tx, id)))
      }
      await oldTerritory(tx, id, 'D001', 'hotel')
      const phone = await tx.territoryKind.create({ data: { key: 'Phone', letter: 'P', congregationId: id } })
      await tx.territory.updateMany({ where: { congregationId: id }, data: { kindId: phone.id } })
      const [{ type }] = await tx.$queryRaw<{ type: string }[]>`
        SELECT "type"::text AS type FROM "Territory" WHERE "congregationId" = ${id}`
      return { steps, type }
    })
    expect(seen).toEqual({ steps: ['Hotel', null], type: 'phones' })
  })

  it('gives the old columns a value that is neither homes nor businesses for a type they never knew', async () => {
    const seen = await rolledBack(async tx => {
      const congregationId = await congregation(tx)
      const data = { name: 'Marchés', isBuiltIn: false, isSurveyed: true, congregationId }
      const kind = await tx.territoryKind.create({ data: { ...data, key: 'markets', letter: 'M' } })
      const territory = await tx.territory.create({ data: { number: 'M001', kindId: kind.id, congregationId } })
      const entrance = await tx.buildingEntrance.create({ data: { territoryKindId: kind.id, congregationId } })
      // The client no longer reads the old column.
      const [{ type }] = await tx.$queryRaw<{ type: string }[]>`
        SELECT "type"::text AS type FROM "Territory" WHERE "id" = ${territory.id}`
      return { type, kind: entrance.kind, kept: territory.kindId === kind.id }
    })
    expect(seen).toEqual({ type: 'campus', kind: 'Campus', kept: true })
  })

  it('finds another letter for a type written without one when its own is taken', async () => {
    const seen = await rolledBack(async tx => {
      const congregationId = await congregation(tx)
      await tx.territoryKind.create({
        data: { key: 'harbours', name: 'Ports', letter: 'H', isBuiltIn: false, isSurveyed: true, congregationId },
      })
      await oldTerritory(tx, congregationId, 'X1', 'hotel')
      return types(tx, congregationId)
    })
    expect(seen.Hotel.letter).toBe('HA')
  })

  it.each([
    ['a type of another congregation', 'Territory_kindId_congregationId_fkey'],
    ['a type made by entrance without an entrance of its own', 'TerritoryKind_isSurveyed_check'],
  ])('refuses %s', async (_, constraint) => {
    const refused = rolledBack(async tx => {
      const congregationId = await congregation(tx)
      const other = await congregation(tx)
      const isSurveyed = constraint !== 'TerritoryKind_isSurveyed_check'
      const kind = await tx.territoryKind.create({
        data: { key: 'markets', name: 'Marchés', letter: 'M', isBuiltIn: false, isSurveyed, congregationId: other },
      })
      await tx.territory.create({ data: { number: 'M001', kindId: kind.id, congregationId } })
    })
    await expect(refused).rejects.toThrow(constraint)
  })

  it.each([
    ['two types with the same letter', { letter: 'M' }, 'letter'],
    ['a letter that is not a capital', { letter: 'm' }, 'TerritoryKind_letter_check'],
    ['a loan of no day', { letter: 'N', durationDays: 0 }, 'TerritoryKind_durationDays_check'],
  ])('refuses %s', async (_, over, constraint) => {
    const refused = rolledBack(async tx => {
      const own = { isBuiltIn: false, isSurveyed: true, congregationId: await congregation(tx) }
      await tx.territoryKind.create({ data: { ...own, key: 'markets', letter: 'M' } })
      await tx.territoryKind.create({ data: { ...own, key: 'ports', ...over } })
    })
    await expect(refused).rejects.toThrow(constraint)
  })

  it('refuses an entrance that is a home and that of a type at once, should its trigger ever go', async () => {
    const refused = rolledBack(async tx => {
      const congregationId = await congregation(tx)
      const kind = await tx.territoryKind.create({
        data: { key: 'markets', letter: 'M', isBuiltIn: false, isSurveyed: true, congregationId },
      })
      await tx.$executeRaw`ALTER TABLE "BuildingEntrance" DISABLE TRIGGER "BuildingEntrance_kind_in_step"`
      await tx.buildingEntrance.create({ data: { territoryKindId: kind.id, congregationId } })
    })
    await expect(refused).rejects.toThrow('BuildingEntrance_kind_check')
  })
})
