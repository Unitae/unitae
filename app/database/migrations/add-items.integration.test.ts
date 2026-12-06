import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { applyStandIns } from './stand-ins'

// Runs against DB_URL rather than DB_RUNTIME_URL: a migration executes as the schema owner. Its tables, functions and
// triggers are already applied (CI migrates first). Only the statements after the `-- backfill` marker are replayed,
// inside a rolled-back transaction: the function bodies above it hold semicolons a plain split would cut through.
const adapter = new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 })
const testDb = new PrismaClient({ adapter })

const SQL = readFileSync(join(import.meta.dirname, '20261125090000_add_items', 'migration.sql'), 'utf8')
const MARKER = '\n-- backfill'
const BACKFILL = SQL.slice(SQL.indexOf(MARKER))
  .split('\n')
  .filter(line => !line.trimStart().startsWith('--'))
  .join('\n')
  .split(';')
  .map(statement => statement.trim())
  .filter(statement => statement.length > 0)

const DATA_WRITE = /^(INSERT INTO|DELETE FROM)\b/

// The old tables (the programme's parts and services, as their rows were written before the drop) and the new ones, each
// read into one shape so the backfill can be compared with them. Rows are keyed by the old row they come from
// (`part:<id>`, `service:<id>`), so the new ids never matter. Services read as items with the programme columns at
// their defaults. The old side is recreated as stand-ins (stand-ins.ts): PR 9e-2 drops those tables.
interface ItemTables {
  templateItems: Record<string, unknown>[]
  templateItemRoles: Record<string, unknown>[]
  items: Record<string, unknown>[]
  itemRoles: Record<string, unknown>[]
}

const TEMPLATE_COLUMNS = `"name", "key", "section", "track", "trackOrder", "order", "durationMin", "allowExternalSpeaker",
  "speakerLabel", "readerLabel", "templateId", "scheduleTemplateId", "presetId"`
const ITEM_COLUMNS = `"name", "order", "topic", "note", "hasConflict", "section", "track", "trackOrder", "durationMin",
  "speakerLabel", "readerLabel", "eventId", "scheduleId", "presetId", "assigneeId", "assistantId", "allowExternalSpeaker",
  "externalSpeakerId", "createdAt", "updatedAt"`

const OLD_READS: Record<keyof ItemTables, string> = {
  templateItems: `
    SELECT 'part:' || "id" AS "k", ${TEMPLATE_COLUMNS} FROM (
      SELECT p.*, NULL::text AS "key" FROM "TemplatePart" p WHERE p."congregationId" = $1) t
    UNION ALL
    SELECT 'service:' || "id", "name", "key", '', '', NULL, "order", NULL, false, NULL, NULL, "templateId",
      "scheduleTemplateId", "presetId"
    FROM "TemplateServicePart" WHERE "congregationId" = $1`,
  templateItemRoles: `
    SELECT 'part:' || "partId" AS "k", "roleId", CASE "asKind" WHEN 'speaker' THEN 'main' WHEN 'reader' THEN 'second'
      ELSE "asKind" END AS "slot"
    FROM "TemplatePartAllowedRole" WHERE "congregationId" = $1
    UNION ALL
    SELECT 'service:' || "servicePartId", "roleId", 'main' FROM "TemplateServicePartAllowedRole"
    WHERE "congregationId" = $1`,
  items: `
    SELECT 'part:' || "id" AS "k", 'part:' || "partId" AS "template", ${ITEM_COLUMNS}
    FROM "EventPart" WHERE "congregationId" = $1
    UNION ALL
    SELECT 'service:' || "id", 'service:' || "servicePartId", "name", "order", '', "note", "hasConflict", '', '', NULL,
      NULL, NULL, NULL, "eventId", "scheduleId", "presetId", "assigneeId", NULL, false, NULL, "createdAt", "updatedAt"
    FROM "EventServicePart" WHERE "congregationId" = $1`,
  itemRoles: `
    SELECT 'part:' || "eventPartId" AS "k", "roleId", CASE "asKind" WHEN 'speaker' THEN 'main'
      WHEN 'reader' THEN 'second' ELSE "asKind" END AS "slot"
    FROM "EventPartAllowedRole" WHERE "congregationId" = $1
    UNION ALL
    SELECT 'service:' || "eventServicePartId", "roleId", 'main' FROM "EventServicePartAllowedRole"
    WHERE "congregationId" = $1`,
}

const LEGACY_KEY = (alias: string) =>
  `CASE WHEN ${alias}."legacyPartId" IS NOT NULL THEN 'part:' || ${alias}."legacyPartId"
    ELSE 'service:' || ${alias}."legacyServiceId" END`

const NEW_READS: Record<keyof ItemTables, string> = {
  templateItems: `
    SELECT ${LEGACY_KEY('ti')} AS "k", ${TEMPLATE_COLUMNS.replace(/"(\w+)"/g, 'ti."$1"')}
    FROM "TemplateItem" ti WHERE ti."congregationId" = $1`,
  templateItemRoles: `
    SELECT ${LEGACY_KEY('ti')} AS "k", r."roleId", r."slot"
    FROM "TemplateItemAllowedRole" r JOIN "TemplateItem" ti ON ti."id" = r."itemId" WHERE r."congregationId" = $1`,
  items: `
    SELECT ${LEGACY_KEY('i')} AS "k", CASE WHEN ti."id" IS NULL THEN NULL ELSE ${LEGACY_KEY('ti')} END AS "template",
      ${ITEM_COLUMNS.replace(/"(\w+)"/g, 'i."$1"')}
    FROM "Item" i LEFT JOIN "TemplateItem" ti ON ti."id" = i."templateItemId" WHERE i."congregationId" = $1`,
  itemRoles: `
    SELECT ${LEGACY_KEY('i')} AS "k", r."roleId", r."slot"
    FROM "ItemAllowedRole" r JOIN "Item" i ON i."id" = r."itemId" WHERE r."congregationId" = $1`,
}

type RawQuery = { $queryRawUnsafe: (query: string, ...values: unknown[]) => Promise<unknown> }

async function readTables(db: RawQuery, queries: Record<keyof ItemTables, string>, congregationId: number) {
  const tables = {} as ItemTables
  for (const name of Object.keys(queries) as (keyof ItemTables)[]) {
    const rows = (await db.$queryRawUnsafe(queries[name], congregationId)) as Record<string, unknown>[]
    tables[name] = rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  }
  return tables
}

class Rollback extends Error {}

interface Result {
  /** The old tables, read once the fixture is written. */
  old: ItemTables
  /** Rows left in the new tables once emptied, before the backfill runs. */
  emptied: number
  /** The new tables once filled by the backfill. */
  backfilled: ItemTables
  /** The same, after a second run. */
  rerun: ItemTables
  /** After a stale copy, a lost allowed role and stray rows the old tables do not have, before the backfill again. */
  damaged: ItemTables
  /** The same, once the backfill ran again. */
  repaired: ItemTables
}

let memo: Promise<Result> | undefined

/**
 * A template with a part and a service, an event made from it with both, a custom part, every slot of allowed roles.
 * Every compared column holds a value of its own somewhere, so a column copied into another one shows.
 */
function snapshot(): Promise<Result> {
  memo ??= (async () => {
    let result: Result | undefined
    try {
      await testDb.$transaction(async tx => {
        // The old tables and the legacy keys are dropped by PR 9e-2: stand-ins for this transaction only.
        await applyStandIns(
          tx,
          'templatePart',
          'templateServicePart',
          'eventPart',
          'eventServicePart',
          'templatePartAllowedRole',
          'eventPartAllowedRole',
          'templateServicePartAllowedRole',
          'eventServicePartAllowedRole',
          'legacyKeys',
          'templateItemTemplateId',
          // The backfill writes items and template items the drop made NOT NULL (the old shape the test replays).
          'nullableSchedules',
        )
        const stamp = `items-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        const speakerRole = await tx.role.create({ data: { key: `speaker-${stamp}`, name: 'speaker', congregationId } })
        const readerRole = await tx.role.create({ data: { key: `reader-${stamp}`, name: 'reader', congregationId } })
        const member = await tx.member.create({ data: { firstname: 'Paul', lastname: 'MARTIN', congregationId } })
        const reader = await tx.member.create({ data: { firstname: 'Luc', lastname: 'ROUX', congregationId } })
        const speaker = await tx.externalSpeaker.create({ data: { name: 'Jean DURAND', congregationId } })
        const preset = await tx.partPreset.create({ data: { key: `reading-${stamp}`, congregationId } })
        const servicePreset = await tx.partPreset.create({
          data: { key: `sound-${stamp}`, scope: 'service', congregationId },
        })
        const template = await tx.eventTemplate.create({
          data: { name: 'Réunion de semaine', key: `midweek-${stamp}`, congregationId },
        })
        const programmeTemplate = await tx.scheduleTemplate.create({
          data: { name: 'Réunion de semaine', kind: 'programme', congregationId },
        })
        const dutyTemplate = await tx.scheduleTemplate.create({
          data: { key: 'services', kind: 'duty', congregationId },
        })
        const [part] = await tx.$queryRaw<{ id: number }[]>`
          INSERT INTO "TemplatePart" ("name", "section", "track", "trackOrder", "order", "durationMin",
            "allowExternalSpeaker", "speakerLabel", "readerLabel", "templateId", "scheduleTemplateId", "presetId",
            "congregationId")
          VALUES ('Lecture', 'Joyaux', 'Salle B', 3, 2, 4, true, 'Étudiant', 'Lecteur', ${template.id},
            ${programmeTemplate.id}, ${preset.id}, ${congregationId})
          RETURNING "id"`
        await tx.$executeRaw`INSERT INTO "TemplatePartAllowedRole" ("partId", "roleId", "asKind", "congregationId")
          VALUES (${part.id}, ${speakerRole.id}, 'speaker', ${congregationId}),
                 (${part.id}, ${readerRole.id}, 'reader', ${congregationId})`
        const [service] = await tx.$queryRaw<{ id: number }[]>`
          INSERT INTO "TemplateServicePart" ("name", "key", "order", "templateId", "scheduleTemplateId", "presetId",
            "congregationId")
          VALUES ('Sono', ${`sound-${stamp}`}, 1, ${template.id}, ${dutyTemplate.id}, ${servicePreset.id},
            ${congregationId})
          RETURNING "id"`
        await tx.$executeRaw`INSERT INTO "TemplateServicePartAllowedRole" ("servicePartId", "roleId", "congregationId")
          VALUES (${service.id}, ${speakerRole.id}, ${congregationId})`
        const event = await tx.event.create({
          data: {
            name: 'Réunion',
            startDate: new Date('2026-12-03T18:00:00Z'),
            endDate: new Date('2026-12-03T19:45:00Z'),
            templateId: template.id,
            congregationId,
          },
        })
        const programme = await tx.schedule.create({
          data: { eventId: event.id, name: 'Réunion de semaine', kind: 'programme', congregationId },
        })
        const duties = await tx.schedule.create({
          data: { eventId: event.id, key: 'services', kind: 'duty', order: 1, congregationId },
        })
        const [eventPart] = await tx.$queryRaw<{ id: number }[]>`
          INSERT INTO "EventPart" ("name", "topic", "note", "section", "track", "trackOrder", "order", "durationMin",
            "speakerLabel", "readerLabel", "eventId", "scheduleId", "partId", "presetId", "assigneeId", "assistantId",
            "allowExternalSpeaker", "externalSpeakerId", "hasConflict", "congregationId")
          VALUES ('Lecture', 'Matthieu 5', 'Verset 3', 'Joyaux', 'Salle B', 3, 2, 4, 'Étudiant', 'Lecteur', ${event.id},
            ${programme.id}, ${part.id}, ${preset.id}, ${member.id}, ${reader.id}, true, ${speaker.id}, true,
            ${congregationId})
          RETURNING "id"`
        await tx.$executeRaw`INSERT INTO "EventPartAllowedRole" ("eventPartId", "roleId", "asKind", "congregationId")
          VALUES (${eventPart.id}, ${speakerRole.id}, 'speaker', ${congregationId}),
                 (${eventPart.id}, ${readerRole.id}, 'reader', ${congregationId})`
        await tx.$executeRaw`INSERT INTO "EventPart" ("name", "eventId", "congregationId")
          VALUES ('Annonces', ${event.id}, ${congregationId})`
        const [eventService] = await tx.$queryRaw<{ id: number }[]>`
          INSERT INTO "EventServicePart" ("name", "note", "order", "hasConflict", "eventId", "scheduleId",
            "servicePartId", "presetId", "assigneeId", "congregationId")
          VALUES ('Sono', 'Micro 2', 1, true, ${event.id}, ${duties.id}, ${service.id}, ${servicePreset.id},
            ${member.id}, ${congregationId})
          RETURNING "id"`
        await tx.$executeRaw`INSERT INTO "EventServicePartAllowedRole" ("eventServicePartId", "roleId", "congregationId")
          VALUES (${eventService.id}, ${speakerRole.id}, ${congregationId})`

        const old = await readTables(tx, OLD_READS, congregationId)

        // As before the triggers existed: the new tables empty, the old ones full.
        await tx.$executeRawUnsafe('DELETE FROM "Item" WHERE "congregationId" = $1', congregationId)
        await tx.$executeRawUnsafe('DELETE FROM "TemplateItem" WHERE "congregationId" = $1', congregationId)
        const [{ count: emptied }] = await tx.$queryRawUnsafe<{ count: number }[]>(
          `SELECT ((SELECT COUNT(*) FROM "Item" WHERE "congregationId" = $1)
             + (SELECT COUNT(*) FROM "TemplateItem" WHERE "congregationId" = $1))::int AS "count"`,
          congregationId,
        )
        const backfill = async () => {
          for (const statement of BACKFILL) await tx.$executeRawUnsafe(statement)
          return readTables(tx, NEW_READS, congregationId)
        }
        const backfilled = await backfill()
        const rerun = await backfill()

        // A stale copy, a lost allowed role, and rows the old tables do not have: an allowed role in a slot a duty has
        // no use for, an item and a template item whose old row is gone.
        await tx.$executeRawUnsafe(
          `UPDATE "Item" SET "name" = 'stale', "assigneeId" = NULL WHERE "congregationId" = $1 AND "legacyServiceId" IS NOT NULL`,
          congregationId,
        )
        await tx.$executeRawUnsafe(
          `DELETE FROM "ItemAllowedRole" WHERE "congregationId" = $1 AND "slot" = 'second'`,
          congregationId,
        )
        await tx.$executeRawUnsafe(
          `INSERT INTO "ItemAllowedRole" ("itemId", "roleId", "slot", "congregationId")
           SELECT "id", $2, 'second', $1 FROM "Item" WHERE "congregationId" = $1 AND "legacyServiceId" IS NOT NULL`,
          congregationId,
          readerRole.id,
        )
        await tx.$executeRawUnsafe(
          `INSERT INTO "Item" ("eventId", "updatedAt", "legacyPartId", "congregationId")
           VALUES ($2, CURRENT_TIMESTAMP, 2147483647, $1)`,
          congregationId,
          event.id,
        )
        await tx.$executeRawUnsafe(
          // Of the fixture's kind: a template item belongs to its kind or its schedule template (9c).
          `INSERT INTO "TemplateItem" ("name", "legacyServiceId", "templateId", "congregationId")
           VALUES ('Parti', 2147483647, $2, $1)`,
          congregationId,
          template.id,
        )
        const damaged = await readTables(tx, NEW_READS, congregationId)
        const repaired = await backfill()

        result = { old, emptied, backfilled, rerun, damaged, repaired }
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    if (!result) throw new Error('the fixture never ran')
    return result
  })()
  return memo
}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('add_items migration', () => {
  it('copies what exists into empty tables, and changes nothing on a second run', async () => {
    const { old, emptied, backfilled, rerun } = await snapshot()

    expect(old.templateItems).toHaveLength(2)
    expect(old.items).toHaveLength(3)
    expect(emptied).toBe(0)
    expect(backfilled).toEqual(old)
    expect(rerun).toEqual(old)
  })

  it('refreshes a stale copy, restores a lost role and removes what has no old row on a re-run', async () => {
    const { old, damaged, repaired } = await snapshot()

    expect(damaged.items).toHaveLength(old.items.length + 1)
    expect(damaged.templateItems).toHaveLength(old.templateItems.length + 1)
    expect(damaged.itemRoles).not.toEqual(old.itemRoles)
    expect(damaged.items).toContainEqual(expect.objectContaining({ name: 'stale' }))
    expect(repaired).toEqual(old)
  })

  it('isolates the four tables by congregation', async () => {
    const rows = await testDb.$queryRaw<{ relname: string; forced: boolean; policies: bigint }[]>`
      SELECT c.relname, c.relforcerowsecurity AS forced,
             (SELECT COUNT(*) FROM pg_policies p WHERE p.tablename = c.relname AND p.policyname = 'tenant_isolation') AS policies
      FROM pg_class c
      WHERE c.relname IN ('TemplateItem', 'TemplateItemAllowedRole', 'Item', 'ItemAllowedRole') AND c.relkind = 'r'
      ORDER BY c.relname`
    expect(rows).toEqual(
      ['Item', 'ItemAllowedRole', 'TemplateItem', 'TemplateItemAllowedRole'].map(relname => ({
        relname,
        forced: true,
        policies: 1n,
      })),
    )
  })

  it('keeps every data write after the marker, none cut by the split', () => {
    expect(SQL.split(MARKER)).toHaveLength(2)
    expect(BACKFILL).toHaveLength(16)
    expect(BACKFILL.every(statement => DATA_WRITE.test(statement))).toBe(true)
  })
})
