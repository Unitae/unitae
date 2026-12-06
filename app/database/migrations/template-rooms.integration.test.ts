import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { applyStandIns } from './stand-ins'

// 20261130090000_template_rooms: a template's copies become one part held in their rooms, and template parts stop
// carrying a room in `track`. CI applies the migration before the suite: the merge is exercised by writing copies the
// way older code did (or an older archive restores them) and calling the shipped `merge_template_part_copies` again.
// The part and room rows are written in SQL, the rooms the template part trigger would have written among them: the
// old tables are dropped by PR 9e-2, and so is that trigger (its cases are retired with it, see below).

// Runs against DB_URL rather than DB_RUNTIME_URL: a migration executes as the schema owner.
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

afterAll(async () => {
  await db.$disconnect()
})

const shipped = readFileSync(join(__dirname, '20261130090000_template_rooms', 'migration.sql'), 'utf8')
/** Top-level statements of a migration file, a `$$` function body kept whole. */
function statementsOf(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  let inBody = false
  for (const line of sql.split('\n')) {
    if (!inBody && line.trimStart().startsWith('--')) continue
    current += `${line}\n`
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inBody = !inBody
    if (!inBody && line.trimEnd().endsWith(';')) {
      statements.push(current.trim())
      current = ''
    }
  }
  return statements.filter(statement => statement !== '')
}

/** #648's own trigger function and prune, as a database still runs them when this migration starts. */
const previous = statementsOf(
  readFileSync(join(__dirname, '20261129090000_parallel_rooms', 'migration.sql'), 'utf8'),
).filter(
  statement =>
    statement.startsWith('CREATE OR REPLACE FUNCTION "template_part_room"()') ||
    statement.startsWith('CREATE OR REPLACE FUNCTION "prune_schedule_template_rooms"('),
)

/** The merge, for one congregation as a restore runs it, or for all as the migration did. */
const merge = (tx: PrismaClient, congregationId: number | null) =>
  tx.$queryRawUnsafe<{ merged: number }[]>('SELECT "merge_template_part_copies"($1) AS merged', congregationId)

/** Each part left in the template, its track and its rooms by name (the main room shows its key). */
async function partsOf(f: Fixture) {
  const parts = await f.tx.$queryRawUnsafe<{ id: number; name: string; track: string }[]>(
    `SELECT "id", "name", "track" FROM "TemplatePart" WHERE "scheduleTemplateId" = $1 ORDER BY "order" ASC, "id" ASC`,
    f.scheduleTemplateId,
  )
  const rows = await f.tx.$queryRawUnsafe<{ templatePartId: number; key: string | null; name: string | null }[]>(
    `SELECT r."templatePartId", t."key", t."name" FROM "TemplatePartRoom" r
     JOIN "ScheduleTemplateRoom" t ON t."id" = r."roomId" WHERE r."templatePartId" = ANY($1::int[])`,
    parts.map(part => part.id),
  )
  return parts.map(part => ({
    id: part.id,
    name: part.name,
    track: part.track,
    rooms: rows
      .filter(row => row.templatePartId === part.id)
      .map(row => (row.key === 'main' ? 'main' : (row.name ?? '?')))
      .sort(),
  }))
}

/** A template room of a template, named as the editor names it; the main room is the schedule template's own. */
async function templateRoom(
  tx: PrismaClient,
  scheduleTemplateId: number,
  congregationId: number,
  name: string,
  order: number,
  key: string | null,
): Promise<number> {
  await tx.$executeRawUnsafe(
    `INSERT INTO "ScheduleTemplateRoom" ("key", "name", "order", "scheduleTemplateId", "congregationId", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`,
    key,
    name,
    order,
    scheduleTemplateId,
    congregationId,
  )
  if (key === 'main') {
    // The main room exists unnamed from the schedule template's own insert: its name is the editor's.
    await tx.$executeRawUnsafe(
      `UPDATE "ScheduleTemplateRoom" SET "name" = $2 WHERE "scheduleTemplateId" = $1 AND "key" = 'main'`,
      scheduleTemplateId,
      name,
    )
  }
  const [row] =
    key == null
      ? await tx.$queryRawUnsafe<{ id: number }[]>(
          `SELECT "id" FROM "ScheduleTemplateRoom" WHERE "scheduleTemplateId" = $1 AND "name" = $2 LIMIT 1`,
          scheduleTemplateId,
          name,
        )
      : await tx.$queryRawUnsafe<{ id: number }[]>(
          `SELECT "id" FROM "ScheduleTemplateRoom" WHERE "scheduleTemplateId" = $1 AND "key" = 'main' LIMIT 1`,
          scheduleTemplateId,
        )
  return row.id
}

/** A template part written with its track and its rooms, as the editor's writer leaves them in the database. */
async function writePart(
  tx: PrismaClient,
  part: { name: string; section: string; track: string; order: number; templateId: number; scheduleTemplateId: number },
  congregationId: number,
  rooms: number[],
): Promise<number> {
  const [row] = await tx.$queryRawUnsafe<{ id: number }[]>(
    `INSERT INTO "TemplatePart" ("name", "section", "track", "order", "templateId", "scheduleTemplateId", "congregationId")
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING "id"`,
    part.name,
    part.section,
    part.track,
    part.order,
    part.templateId,
    part.scheduleTemplateId,
    congregationId,
  )
  for (const roomId of rooms) {
    await tx.$executeRawUnsafe(
      `INSERT INTO "TemplatePartRoom" ("templatePartId", "roomId", "congregationId") VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      row.id,
      roomId,
      congregationId,
    )
  }
  return row.id
}

class Rollback extends Error {}

interface Fixture {
  tx: PrismaClient
  congregationId: number
  scheduleTemplateId: number
  kindId: number
  partIds: Record<string, number>
}

/**
 * Copies as older code wrote them: « Lecture » in « Salle principale » and in « Deuxième école » (same section and
 * order), « Visite » alone in « Annexe », « Discours » for everyone.
 */
async function inFixture<T>(fn: (f: Fixture) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await db.$transaction(async t => {
      const tx = t as unknown as PrismaClient
      // The template parts and their rooms are dropped by PR 9e-2: stand-ins, for this transaction only.
      await applyStandIns(tx, 'templatePart', 'templatePartRoom', 'legacyKeys', 'eventPart')
      const stamp = `trooms-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      const scheduleTemplateId = (
        await tx.scheduleTemplate.create({ data: { name: stamp, kind: 'programme', congregationId } })
      ).id
      const kindId = (await tx.eventTemplate.create({ data: { name: stamp, key: `${stamp}-k`, congregationId } })).id
      const main = await templateRoom(tx, scheduleTemplateId, congregationId, 'Salle principale', 0, 'main')
      const second = await templateRoom(tx, scheduleTemplateId, congregationId, 'Deuxième école', 1, null)
      const annexe = await templateRoom(tx, scheduleTemplateId, congregationId, 'Annexe', 2, null)
      const base = { section: 'Joyaux', templateId: kindId, scheduleTemplateId }
      const partIds = {
        discours: await writePart(tx, { ...base, name: 'Discours', track: '', order: 1 }, congregationId, [main]),
        lectureMain: await writePart(
          tx,
          { ...base, name: 'Lecture', track: 'Salle principale', order: 2 },
          congregationId,
          [main],
        ),
        lectureSecond: await writePart(
          tx,
          { ...base, name: 'Lecture', track: 'Deuxième école', order: 2 },
          congregationId,
          [second],
        ),
        visite: await writePart(tx, { ...base, name: 'Visite', track: 'Annexe', order: 3 }, congregationId, [annexe]),
      }
      result = await fn({ tx, congregationId, scheduleTemplateId, kindId, partIds })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return result as T
}

describe('20261130090000_template_rooms, applied as it ships over #648', () => {
  // Retired with the template part trigger (D8): the whole file as it ships over #648's trigger, a template part written
  // by the trigger's room fill-in, and the item link through a legacy key. Nothing of the merge depends on them.
  it('runs the merge for every congregation, as it ships', () => {
    expect(shipped).toContain('SELECT "merge_template_part_copies"(NULL);')
  })
})

describe('20261130090000_template_rooms', () => {
  it('never merges the parts of two kinds that share a schedule template', async () => {
    const left = await inFixture(async f => {
      const other = await f.tx.eventTemplate.create({
        data: { name: 'autre', key: `autre-${f.congregationId}`, congregationId: f.congregationId },
      })
      await f.tx
        .$executeRaw`UPDATE "TemplatePart" SET "templateId" = ${other.id} WHERE "id" = ${f.partIds.lectureSecond}`
      await merge(f.tx, f.congregationId)
      const [row] = await f.tx.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM "TemplatePart" WHERE "id" IN (${f.partIds.lectureMain}, ${f.partIds.lectureSecond})`
      return Number(row.n)
    })
    expect(left).toBe(2)
  })

  it('merges one congregation’s copies only, and says how many went', async () => {
    const { mine, theirs } = await inFixture(async f => {
      const other = await f.tx.congregation.create({
        data: { name: `${f.congregationId}-o`, slug: `${f.congregationId}-o`, active: true },
      })
      const template = await f.tx.scheduleTemplate.create({
        data: { name: 'o', kind: 'programme', congregationId: other.id },
      })
      const kind = await f.tx.eventTemplate.create({
        data: { name: 'o', key: `o-${other.id}`, congregationId: other.id },
      })
      const main = await templateRoom(f.tx, template.id, other.id, 'Salle principale', 0, 'main')
      const second = await templateRoom(f.tx, template.id, other.id, 'Deuxième école', 1, null)
      const base = { section: 'Joyaux', order: 2, templateId: kind.id, scheduleTemplateId: template.id }
      await writePart(f.tx, { ...base, name: 'Lecture', track: 'Salle principale' }, other.id, [main])
      await writePart(f.tx, { ...base, name: 'Lecture', track: 'Deuxième école' }, other.id, [second])
      const [mineRow] = await merge(f.tx, f.congregationId)
      const [row] = await f.tx.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM "TemplatePart" WHERE "congregationId" = ${other.id}`
      return { mine: mineRow?.merged, theirs: Number(row.n) }
    })
    expect(mine).toBe(1)
    expect(theirs).toBe(2)
  })

  it('makes a template’s copies one part held in their rooms, the main room’s copy kept', async () => {
    const { parts, ids } = await inFixture(async f => {
      await merge(f.tx, f.congregationId)
      return { parts: await partsOf(f), ids: f.partIds }
    })
    expect(parts).toEqual([
      { id: ids.discours, name: 'Discours', track: '', rooms: ['main'] },
      { id: ids.lectureMain, name: 'Lecture', track: '', rooms: ['Deuxième école', 'main'] },
      // Alone in another room: held in the main room too, as every part in parallel is.
      { id: ids.visite, name: 'Visite', track: '', rooms: ['Annexe', 'main'] },
    ])
  })
})
