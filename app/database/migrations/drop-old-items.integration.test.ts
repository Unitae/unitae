import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { applyStandIns } from './stand-ins'

// PR 9e-2's migration, read from its shipped file. Runs against DB_URL rather than DB_RUNTIME_URL: a migration executes as
// the schema owner. Every fixture is rolled back. On a database where the migration already ran (CI's, after migrate
// deploy), the catch-up fixtures lift the constraints and recreate the shapes the migration dropped, as stand-ins; the
// catalog checks read the migrated database as it is.

const adapter = new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 })
const testDb = new PrismaClient({ adapter })

const MIGRATION = '20261221090000_drop_old_items'
const RESET = "SET LOCAL app.system_content = ''"
const DOLLAR_TAG = /^\$[A-Za-z_]*\$/
const CONSTRAINT_OWNER = /DROP CONSTRAINT IF EXISTS "TemplateItem_owner_check"/
const CONSTRAINT_TEMPLATE_LEGACY = /DROP CONSTRAINT IF EXISTS "TemplateItem_legacy_check"/
const CONSTRAINT_ITEM_LEGACY = /DROP CONSTRAINT IF EXISTS "Item_legacy_check"/
const COLUMN_LEGACY_PART = /DROP COLUMN "legacyPartId"/
const COLUMN_TEMPLATE_ID = /DROP COLUMN "templateId"/
const DROP_TABLE = /^DROP TABLE "(?!catch_up)/
const DROP_FIRST_TABLE = /^DROP TABLE "EventPartAllowedRole"/
const DROP_TRIGGER_LAST = /^DROP TRIGGER IF EXISTS "TemplateServicePartAllowedRole_mirror"/
const DROP_FUNCTION = /^DROP FUNCTION IF EXISTS/
const DROP_FUNCTION_LAST = /^DROP FUNCTION IF EXISTS "merge_template_part_copies"/
const CREATE_FUNCTION = /^CREATE OR REPLACE FUNCTION/
const CREATE_TEMPLATE_ITEM_ROOM = /^CREATE OR REPLACE FUNCTION "template_item_room"/
const NOT_NULL_TEMPLATE_ITEM = /ALTER COLUMN "scheduleTemplateId" SET NOT NULL/
const NOT_NULL_ITEM = /ALTER COLUMN "scheduleId" SET NOT NULL/
const FK_CASCADE = /"TemplateItem_scheduleTemplateId_fkey"[\s\S]*ON DELETE CASCADE/
const DATA_WRITE = /^(INSERT|UPDATE|DELETE)\b/
const FUNCTION_NAME = /FUNCTION "?(\w+)"?/
const DO_BLOCK = /^DO\b/
const UNKNOWN_KIND_MESSAGE = /PR 9e-2 stopped: an item without a schedule/
const NO_TEMPLATE_MESSAGE = /PR 9e-2 stopped: a template item without a schedule template/
const DROPPED_TABLE_NAME =
  /\b(EventPart|EventServicePart|TemplatePart|TemplateServicePart|TemplatePartRoom|TemplateResponsible|EventPartAllowedRole|EventServicePartAllowedRole|TemplatePartAllowedRole|TemplateServicePartAllowedRole)\b/
const DROPPED_LEGACY_KEY = /legacyPartId|legacyServiceId/
const DROPPED_EVENT_TEMPLATE_COLUMN = /"(weekDay|isRecurring|startTime|endTime|generatedUntil)"/
const MIRROR_TRIGGER = /_mirror$|^TemplatePart_room$/
const QUOTED_EVENT_TEMPLATE = /"EventTemplate"/
const QUOTED_TEMPLATE_ITEM = /"TemplateItem"/
const QUOTED_TEMPLATE_ID = /"templateId"/
const QUOTED_EVENT = /"Event"/
const QUOTED_STATUS = /"status"/

/** The shipped statements: comments stripped, split on `;` outside dollar-quoted bodies. */
function statementsOf(migration: string): string[] {
  const sql = readFileSync(join(import.meta.dirname, migration, 'migration.sql'), 'utf8')
    .split('\n')
    .filter(line => !line.trimStart().startsWith('--'))
    .join('\n')
  const statements: string[] = []
  let current = ''
  let quote: string | null = null
  for (let i = 0; i < sql.length; i++) {
    if (quote != null) {
      if (sql.startsWith(quote, i)) {
        current += quote
        i += quote.length - 1
        quote = null
      } else {
        current += sql[i]
      }
      continue
    }
    const tag = DOLLAR_TAG.exec(sql.slice(i, i + 32))?.[0]
    if (tag) {
      quote = tag
      current += tag
      i += tag.length - 1
    } else if (sql[i] === ';') {
      if (current.trim()) statements.push(current.trim())
      current = ''
    } else {
      current += sql[i]
    }
  }
  if (current.trim()) statements.push(current.trim())
  return statements
}

const STATEMENTS = statementsOf(MIGRATION)
const CATCH_UP_END = STATEMENTS.indexOf(RESET)
const CATCH_UP = STATEMENTS.slice(0, CATCH_UP_END + 1)

/** The first statement matching a pattern, from `from` on. */
function at(pattern: RegExp, from = 0): number {
  const index = STATEMENTS.findIndex((statement, i) => i >= from && pattern.test(statement))
  if (index < 0) throw new Error(`no statement matches ${pattern}`)
  return index
}

class Rollback extends Error {}

describe('the shipped statements', () => {
  it('runs the catch-ups, then the drops', () => {
    expect(CATCH_UP_END).toBeGreaterThan(0)
    expect(CATCH_UP.some(statement => DO_BLOCK.test(statement))).toBe(true)
    const firstDrop = at(DROP_TABLE)
    expect(firstDrop).toBeGreaterThan(CATCH_UP_END)
    // Between the catch-ups and the first drop, nothing writes data: the rewrites and constraints are DDL.
    const betweenWrites = STATEMENTS.slice(CATCH_UP_END + 1, firstDrop).filter(statement => DATA_WRITE.test(statement))
    expect(betweenWrites).toEqual([])
  })

  it('drops the owner and legacy checks before the columns they name', () => {
    const constraints = Math.max(at(CONSTRAINT_OWNER), at(CONSTRAINT_TEMPLATE_LEGACY), at(CONSTRAINT_ITEM_LEGACY))
    expect(constraints).toBeLessThan(at(COLUMN_LEGACY_PART))
    expect(at(COLUMN_TEMPLATE_ID)).toBeGreaterThan(at(CONSTRAINT_OWNER))
  })

  it('drops the mirror triggers before the tables, and the functions after the tables', () => {
    expect(at(DROP_TRIGGER_LAST)).toBeLessThan(at(DROP_TABLE))
    const firstFunction = at(DROP_FUNCTION)
    expect(firstFunction).toBeGreaterThan(at(DROP_FIRST_TABLE))
    expect(STATEMENTS.at(-1)).toMatch(DROP_FUNCTION_LAST)
  })

  it('rewrites the four surviving functions before the tables and columns go', () => {
    const rewritten = STATEMENTS.filter(statement => CREATE_FUNCTION.test(statement))
      .map(statement => FUNCTION_NAME.exec(statement)?.[1] ?? '')
      .sort()
    expect(rewritten).toEqual([
      'merge_part_copies',
      'merge_template_item_copies',
      'schedule_template_room_for',
      'template_item_room',
    ])
    expect(at(CREATE_TEMPLATE_ITEM_ROOM)).toBeLessThan(at(DROP_TABLE))
  })

  it('makes the two columns required, and cascades a template item with its schedule template', () => {
    expect(at(NOT_NULL_TEMPLATE_ITEM)).toBeLessThan(at(DROP_TABLE))
    expect(at(NOT_NULL_ITEM)).toBeLessThan(at(DROP_TABLE))
    expect(STATEMENTS.join('\n')).toMatch(FK_CASCADE)
  })
})

// The catch-ups: an item without a schedule and a template item without a schedule template, the shapes an older image
// left behind. Stand-ins recreate the legacy keys and templateId and lift NOT NULL, for the transaction only.
interface Placed {
  id: number
  kind: string
  scheduleTemplateId: number | null
  key: string | null
  status: string
  order: number
}

interface CatchUpResult {
  programmeTemplateId: number
  schedules: Placed[]
  partItemScheduleId: number | null
  dutyItemScheduleId: number | null
  partTemplateKind: string | null
  dutyTemplateKind: string | null
  dutyTemplateKey: string | null
  dutyTemplateLinked: boolean
  contentChangedBefore: Date | null
  contentChangedAfter: Date | null
  countsAfterFirstRun: string
  countsAfterSecondRun: string
}

const CATCH_UP_STAND_INS = [
  'templatePart',
  'templateServicePart',
  'eventPart',
  'eventServicePart',
  'templatePartAllowedRole',
  'eventPartAllowedRole',
  'templateServicePartAllowedRole',
  'eventServicePartAllowedRole',
  'templateResponsible',
  'templatePartRoom',
  'eventStatus',
  'kindRecurrence',
  'templateItemTemplateId',
  'legacyKeys',
  'withoutOwnerCheck',
  'nullableSchedules',
] as const

const STAMP_BASE = `drop-old-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`

async function rollBack(work: () => Promise<void>) {
  try {
    await work()
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

let memo: Promise<CatchUpResult> | undefined

function catchUp(): Promise<CatchUpResult> {
  memo ??= (async () => {
    let result: CatchUpResult | undefined
    await rollBack(() =>
      testDb.$transaction(async tx => {
        await applyStandIns(tx, ...CATCH_UP_STAND_INS)
        const congregationId = (
          await tx.congregation.create({ data: { name: STAMP_BASE, slug: STAMP_BASE, active: true } })
        ).id
        const midweek = await tx.eventTemplate.create({
          data: { name: 'Réunion de semaine', key: `midweek-${STAMP_BASE}`, congregationId },
        })
        const programmeTemplate = await tx.scheduleTemplate.create({
          data: { name: 'Réunion de semaine', kind: 'programme', congregationId },
        })
        await tx.eventKindScheduleTemplate.create({
          data: { eventKindId: midweek.id, scheduleTemplateId: programmeTemplate.id, order: 0, congregationId },
        })
        const event = await tx.event.create({
          data: {
            name: 'Réunion',
            startDate: new Date('2027-01-07T18:00:00Z'),
            endDate: new Date('2027-01-07T19:45:00Z'),
            templateId: midweek.id,
            congregationId,
          },
        })

        // Template items written by an older image: a part (no key) and a duty (a key), without a schedule template.
        const [part] = await tx.$queryRaw<
          { id: number }[]
        >`INSERT INTO "TemplateItem" ("name", "templateId", "congregationId")
          VALUES ('Discours', ${midweek.id}, ${congregationId}) RETURNING "id"`
        const [duty] = await tx.$queryRaw<
          { id: number }[]
        >`INSERT INTO "TemplateItem" ("name", "key", "templateId", "congregationId")
          VALUES ('Sono', ${`sound-${STAMP_BASE}`}, ${midweek.id}, ${congregationId}) RETURNING "id"`
        // Items without a schedule: a part by its template item, a duty by its legacy key alone.
        const [partItem] = await tx.$queryRaw<
          { id: number }[]
        >`INSERT INTO "Item" ("name", "eventId", "congregationId", "templateItemId", "updatedAt")
          VALUES ('Discours', ${event.id}, ${congregationId}, ${part.id}, CURRENT_TIMESTAMP) RETURNING "id"`
        const [dutyItem] = await tx.$queryRaw<
          { id: number }[]
        >`INSERT INTO "Item" ("name", "eventId", "congregationId", "legacyServiceId", "updatedAt")
          VALUES ('Sono', ${event.id}, ${congregationId}, 7000001, CURRENT_TIMESTAMP) RETURNING "id"`

        const counts = async () =>
          JSON.stringify(
            (
              await tx.$queryRawUnsafe<unknown[]>(`SELECT
                (SELECT count(*) FROM "Schedule" WHERE "eventId" = ${event.id})::int AS schedules,
                (SELECT count(*) FROM "Item" WHERE "scheduleId" IS NULL)::int AS unscheduled,
                (SELECT count(*) FROM "TemplateItem" WHERE "scheduleTemplateId" IS NULL)::int AS unfiled`)
            )[0],
          )

        // The fixture's own writes (older images, not the system's) mark the event: the catch-ups must leave that mark.
        const contentChangedBefore = (await tx.event.findUniqueOrThrow({ where: { id: event.id } })).contentChangedAt
        for (const statement of CATCH_UP) await tx.$executeRawUnsafe(statement)
        const countsAfterFirstRun = await counts()
        // A second run finds nothing it made: the same counts.
        for (const statement of CATCH_UP) await tx.$executeRawUnsafe(statement)
        const countsAfterSecondRun = await counts()

        const schedules = await tx.$queryRaw<Placed[]>`
          SELECT "id", "kind", "scheduleTemplateId", "key", "status", "order" FROM "Schedule"
          WHERE "eventId" = ${event.id} ORDER BY "kind"`
        const scheduleIdOf = async (itemId: number) =>
          (
            await tx.$queryRaw<{ scheduleId: number | null }[]>`SELECT "scheduleId" FROM "Item" WHERE "id" = ${itemId}`
          )[0].scheduleId
        const templateOf = async (templateItemId: number) => {
          const [row] = await tx.$queryRaw<{ scheduleTemplateId: number }[]>`
            SELECT "scheduleTemplateId" FROM "TemplateItem" WHERE "id" = ${templateItemId}`
          return tx.scheduleTemplate.findUniqueOrThrow({
            where: { id: row.scheduleTemplateId },
            include: { eventKinds: true },
          })
        }
        const partTemplate = await templateOf(part.id)
        const dutyTemplate = await templateOf(duty.id)

        const contentChangedAfter = (await tx.event.findUniqueOrThrow({ where: { id: event.id } })).contentChangedAt
        result = {
          programmeTemplateId: programmeTemplate.id,
          schedules,
          partItemScheduleId: await scheduleIdOf(partItem.id),
          dutyItemScheduleId: await scheduleIdOf(dutyItem.id),
          partTemplateKind: partTemplate.kind,
          dutyTemplateKind: dutyTemplate.kind,
          dutyTemplateKey: dutyTemplate.key,
          dutyTemplateLinked: dutyTemplate.eventKinds.some(link => link.eventKindId === midweek.id),
          contentChangedBefore,
          contentChangedAfter,
          countsAfterFirstRun,
          countsAfterSecondRun,
        }
        throw new Rollback()
      }),
    )
    if (!result) throw new Error('the catch-up fixture never ran')
    return result
  })()
  return memo
}

describe('the catch-ups', () => {
  it('file an item without a schedule under its event schedule of its kind, made as eventScheduleId makes one', async () => {
    const result = await catchUp()
    const programme = result.schedules.find(row => row.kind === 'programme')
    const duty = result.schedules.find(row => row.kind === 'duty')
    expect(programme).toMatchObject({
      scheduleTemplateId: result.programmeTemplateId,
      key: null,
      status: 'draft',
      order: 0,
    })
    expect(duty).toMatchObject({ scheduleTemplateId: null, key: 'services', status: 'draft', order: 1 })
    expect(result.partItemScheduleId).toBe(programme?.id)
    expect(result.dutyItemScheduleId).toBe(duty?.id)
  })

  it('file a template item without a schedule template under its type’s first one of its sort, made when missing', async () => {
    const result = await catchUp()
    expect(result.partTemplateKind).toBe('programme')
    expect(result.dutyTemplateKind).toBe('duty')
    expect(result.dutyTemplateKey).toBe('services')
    expect(result.dutyTemplateLinked).toBe(true)
  })

  it('leaves the event untouched: the system’s writes mark nothing', async () => {
    const result = await catchUp()
    expect(result.contentChangedAfter).toEqual(result.contentChangedBefore)
  })

  it('is idempotent: a second run creates and moves nothing', async () => {
    const result = await catchUp()
    expect(result.countsAfterSecondRun).toBe(result.countsAfterFirstRun)
    expect(JSON.parse(result.countsAfterFirstRun)).toEqual({ schedules: 2, unscheduled: 0, unfiled: 0 })
  })
})

async function runCatchUpOn(
  seed: (tx: Parameters<Parameters<typeof testDb.$transaction>[0]>[0], stamp: string) => Promise<void>,
) {
  await testDb.$transaction(async tx => {
    await applyStandIns(tx, ...CATCH_UP_STAND_INS)
    await seed(tx, `${STAMP_BASE}-${Math.random().toString(36).slice(2)}`)
    for (const statement of CATCH_UP) await tx.$executeRawUnsafe(statement)
  })
}

describe('what the catch-ups refuse', () => {
  it('stops on an item with no kind to file it under, and writes nothing', async () => {
    await expect(
      runCatchUpOn(async (tx, stamp) => {
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        const template = await tx.eventTemplate.create({ data: { name: 'Semaine', key: `w-${stamp}`, congregationId } })
        const event = await tx.event.create({
          data: {
            name: 'Réunion',
            startDate: new Date('2027-01-07T18:00:00Z'),
            endDate: new Date('2027-01-07T19:00:00Z'),
            templateId: template.id,
            congregationId,
          },
        })
        await tx.$queryRaw`INSERT INTO "Item" ("name", "eventId", "congregationId", "updatedAt")
          VALUES ('Orpheline', ${event.id}, ${congregationId}, CURRENT_TIMESTAMP)`
      }),
    ).rejects.toThrow(UNKNOWN_KIND_MESSAGE)
  })

  it('stops on a part of a freeform type, which holds no schedule template', async () => {
    await expect(
      runCatchUpOn(async (tx, stamp) => {
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        const freeform = await tx.eventTemplate.create({ data: { name: 'Libre', key: 'freeform', congregationId } })
        await tx.$queryRaw`INSERT INTO "TemplateItem" ("name", "templateId", "congregationId")
          VALUES ('Libre', ${freeform.id}, ${congregationId})`
      }),
    ).rejects.toThrow(NO_TEMPLATE_MESSAGE)
  })
})

describe('the rewritten functions, on the migrated database', () => {
  it('template_item_room holds a part in its track’s room and the main room, and a duty in none', async () => {
    let rooms: { key: string | null; name: string | null }[] = []
    let dutyRooms = -1
    await rollBack(() =>
      testDb.$transaction(async tx => {
        const congregationId = (
          await tx.congregation.create({
            data: { name: `${STAMP_BASE}-room`, slug: `${STAMP_BASE}-room`, active: true },
          })
        ).id
        const programme = await tx.scheduleTemplate.create({
          data: { name: 'Réunion', kind: 'programme', congregationId },
        })
        const part = await tx.templateItem.create({
          data: {
            name: 'Lecture',
            order: 0,
            track: 'Salle B',
            trackOrder: 2,
            scheduleTemplateId: programme.id,
            congregationId,
          },
        })
        rooms = await tx.$queryRaw`SELECT r."name", r."key" FROM "TemplateItemRoom" l
          JOIN "ScheduleTemplateRoom" r ON r."id" = l."roomId" WHERE l."templateItemId" = ${part.id} ORDER BY r."name"`
        const duty = await tx.scheduleTemplate.create({ data: { key: 'services', kind: 'duty', congregationId } })
        const service = await tx.templateItem.create({
          data: { name: 'Sono', key: `sound-${STAMP_BASE}`, order: 1, scheduleTemplateId: duty.id, congregationId },
        })
        dutyRooms = await tx.templateItemRoom.count({ where: { templateItemId: service.id } })
        throw new Rollback()
      }),
    )
    expect(rooms.map(room => room.key ?? room.name)).toEqual(['Salle B', 'main'])
    expect(dutyRooms).toBe(0)
  })

  it('merge_part_copies makes a copy in another room one part held in both rooms, its speaker and notices kept', async () => {
    let merged = -1
    let again = -1
    let copyLeft = -1
    let survivorRooms: { key: string | null; name: string; assigneeId: number | null }[] = []
    let speakerId = -1
    // Assigned inside the transaction: declared so the compiler does not narrow it to its initial null.
    let notice = null as { entityId: number; debounceKey: string } | null
    let survivorId = -1
    await rollBack(() =>
      testDb.$transaction(async tx => {
        const congregationId = (
          await tx.congregation.create({
            data: { name: `${STAMP_BASE}-merge`, slug: `${STAMP_BASE}-merge`, active: true },
          })
        ).id
        const template = await tx.eventTemplate.create({
          data: { name: 'Réunion', key: `m-${STAMP_BASE}`, congregationId },
        })
        const event = await tx.event.create({
          data: {
            name: 'Réunion',
            startDate: new Date('2027-01-07T18:00:00Z'),
            endDate: new Date('2027-01-07T19:00:00Z'),
            templateId: template.id,
            congregationId,
          },
        })
        const schedule = await tx.schedule.create({
          data: { eventId: event.id, kind: 'programme', key: 'programme', order: 0, congregationId },
        })
        // A new programme gets its main room from the database (schedule_rooms_on_insert), and each item its rooms from its
        // track (Item_room): the survivor in the main room, the copy in « Salle B ».
        await tx.scheduleRoom.create({
          data: { name: 'Salle B', key: null, order: 2, scheduleId: schedule.id, congregationId },
        })
        const survivor = await tx.item.create({
          data: {
            name: 'Discours',
            track: 'Salle principale',
            trackOrder: 1,
            order: 1,
            eventId: event.id,
            scheduleId: schedule.id,
            congregationId,
          },
        })
        const copy = await tx.item.create({
          data: {
            name: 'Discours',
            track: 'Salle B',
            trackOrder: 2,
            order: 1,
            eventId: event.id,
            scheduleId: schedule.id,
            congregationId,
          },
        })
        survivorId = survivor.id
        // The copy's speaker, on its room's row, and a notice waiting for the copy: both go to the part it joins.
        speakerId = (await tx.member.create({ data: { firstname: 'Marc', lastname: 'TEST', congregationId } })).id
        await tx.itemRoom.updateMany({ where: { itemId: copy.id }, data: { assigneeId: speakerId } })
        const actorId = (
          await tx.userAccount.create({
            data: { email: `${STAMP_BASE}-merge@test.com`, password: 'x', congregationId },
          })
        ).id
        await tx.notificationEvent.create({
          data: {
            type: 'programme.assignment.assigned',
            entityType: 'Item',
            entityId: copy.id,
            recipientId: actorId,
            debounceKey: `Item:${copy.id}:user:${actorId}`,
            congregationId,
          },
        })
        const run = async () =>
          (await tx.$queryRawUnsafe<{ merged: number }[]>('SELECT merge_part_copies($1) AS merged', congregationId))[0]
            .merged
        merged = await run()
        again = await run()
        copyLeft = await tx.item.count({ where: { id: copy.id } })
        survivorRooms = await tx.$queryRaw`SELECT r."key", r."name", l."assigneeId" FROM "ItemRoom" l
          JOIN "ScheduleRoom" r ON r."id" = l."roomId" WHERE l."itemId" = ${survivor.id} ORDER BY r."order"`
        notice = await tx.notificationEvent.findFirst({
          where: { congregationId },
          select: { entityId: true, debounceKey: true },
        })
        throw new Rollback()
      }),
    )
    expect(merged).toBe(1)
    // A second run, a restore's, finds nothing a first run did not.
    expect(again).toBe(0)
    expect(copyLeft).toBe(0)
    expect(survivorRooms.map(room => [room.key ?? room.name, room.assigneeId])).toEqual([
      ['main', null],
      ['Salle B', speakerId],
    ])
    expect(notice?.entityId).toBe(survivorId)
    expect(notice?.debounceKey.startsWith(`Item:${survivorId}:user:`)).toBe(true)
  })
})

interface Body {
  name: string
  body: string
}

/** A function or trigger body that still names something this migration drops. */
function namesDropped({ body }: Body): boolean {
  if (DROPPED_TABLE_NAME.test(body) || DROPPED_LEGACY_KEY.test(body)) return true
  // Columns sharing a name with a surviving column: named only on the table that dropped them.
  if (QUOTED_EVENT_TEMPLATE.test(body) && DROPPED_EVENT_TEMPLATE_COLUMN.test(body)) return true
  if (QUOTED_TEMPLATE_ITEM.test(body) && QUOTED_TEMPLATE_ID.test(body)) return true
  return QUOTED_EVENT.test(body) && QUOTED_STATUS.test(body)
}

describe('the catalog, on the migrated database', () => {
  it('names no dropped table, legacy key or column in any function or trigger', async () => {
    const functions = await testDb.$queryRaw<Body[]>`
      SELECT p."proname" AS name, pg_get_functiondef(p."oid") AS body FROM pg_proc p
      WHERE p."pronamespace" = 'public'::regnamespace`
    const triggers = await testDb.$queryRaw<Body[]>`
      SELECT t."tgname" AS name, pg_get_triggerdef(t."oid") AS body FROM pg_trigger t WHERE NOT t."tgisinternal"`
    expect([...functions, ...triggers].filter(namesDropped).map(entry => entry.name)).toEqual([])
  })

  it('has dropped the tables, the legacy checks and the mirror triggers', async () => {
    const tables = await testDb.$queryRaw<{ name: string | null }[]>`
      SELECT to_regclass('"EventPart"')::text AS name`
    expect(tables[0].name).toBeNull()
    const triggers = await testDb.$queryRaw<{ name: string }[]>`
      SELECT "tgname" AS name FROM pg_trigger WHERE NOT "tgisinternal"`
    expect(triggers.map(trigger => trigger.name).filter(name => MIRROR_TRIGGER.test(name))).toEqual([])
    const required = await testDb.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name IN ('Item', 'TemplateItem') AND column_name IN ('scheduleId', 'scheduleTemplateId')
        AND is_nullable = 'NO'`
    expect(required.map(row => row.column_name).sort()).toEqual(['scheduleId', 'scheduleTemplateId'])
  })
})

afterAll(async () => {
  await testDb.$disconnect()
})
