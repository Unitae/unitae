import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { applyStandIns } from './stand-ins'

// 20261217090000_untouched_events records when a person first changed what an event holds (spec §5.1a, plan T13):
// "Event"."contentChangedAt", set on the events that already hold items or answers, then kept by a trigger on the six
// tables that hold an event's content (its audience and its own « restricted » mark joined later, 20261218090000:
// event-audiences.integration.test.ts runs them, the lists here cover them). What is not a person's change leaves it unset: a conflict flag or a timestamp
// touched, a cascade or a SET NULL from deleting a row elsewhere, and the system's own writes (`app.system_content`).
// The file runs whole, in a transaction rolled back, against DB_URL (the schema owner); CI has applied it already.
const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

const SQL = readFileSync(join(import.meta.dirname, '20261217090000_untouched_events', 'migration.sql'), 'utf8')

class Rollback extends Error {}

/** The column list of a trigger's « UPDATE OF … ON », as pg_get_triggerdef writes it. */
const UPDATE_OF = /UPDATE OF (.+?) ON /
/** A row trigger after every write: insert, delete and the watched updates. */
const EVERY_WRITE = /AFTER INSERT OR DELETE OR UPDATE OF .+ FOR EACH ROW/
/** The event's own mark: only when it changes. */
const OWN_MARK = /AFTER UPDATE OF restricted .+ FOR EACH ROW WHEN .*old\.restricted IS DISTINCT FROM new\.restricted/

afterAll(async () => {
  await testDb.$disconnect()
})

type Tx = typeof testDb

interface Fixture {
  congregationId: number
  kindId: number
  /** A job-made event holding nothing, unmarked. */
  fresh: () => Promise<number>
  markedAt: (eventId: number) => Promise<Date | null>
}

/**
 * The event's programme schedule, made when it has none, in the caller's write context: an item needs its schedule
 * (NOT NULL since PR 9e-2), so the fixtures give each one its event's programme, as the app's writers do.
 */
async function programmeOf(tx: Tx, congregationId: number, eventId: number): Promise<number> {
  const found = await tx.schedule.findFirst({ where: { eventId, kind: 'programme' }, select: { id: true } })
  if (found) return found.id
  return (await tx.schedule.create({ data: { eventId, kind: 'programme', key: 'programme', congregationId } })).id
}

/** Runs `fn` in a congregation of its own holding a kind, after the migration ran, rolled back. */
async function migrated<T>(
  fn: (tx: Tx, fixture: Fixture) => Promise<T>,
  before?: (tx: Tx, f: Fixture) => Promise<void>,
) {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async raw => {
        const tx = raw as unknown as Tx
        // The kind's weekday and EventPart (read by the backfill) are dropped by PR 9e-2: stand-ins for this transaction.
        await applyStandIns(tx, 'kindRecurrence', 'eventPart', 'eventServicePart', 'legacyKeys')
        const stamp = `untouched-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        const kindId = (await tx.eventTemplate.create({ data: { name: 'Type', key: stamp, congregationId } })).id
        await tx.$executeRaw`UPDATE "EventTemplate" SET "weekDay" = 4 WHERE "id" = ${kindId}`
        const fixture: Fixture = {
          congregationId,
          kindId,
          fresh: async () =>
            (
              await tx.event.create({
                data: {
                  name: 'Réunion',
                  startDate: new Date('2027-01-07T18:00:00Z'),
                  endDate: new Date('2027-01-07T19:45:00Z'),
                  templateId: kindId,
                  origin: 'job',
                  congregationId,
                },
              })
            ).id,
          markedAt: async eventId =>
            (await tx.event.findFirstOrThrow({ where: { id: eventId }, select: { contentChangedAt: true } }))
              .contentChangedAt,
        }
        await before?.(tx, fixture)
        await tx.$executeRawUnsafe(SQL)
        result = await fn(tx, fixture)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

describe('untouched_events', () => {
  it('adds when a person first changed what an event holds, unset by default', async () => {
    const columns = await testDb.$queryRaw<{ column_default: string | null; is_nullable: string }[]>`
      SELECT column_default, is_nullable FROM information_schema.columns
      WHERE table_name = 'Event' AND column_name = 'contentChangedAt'`
    expect(columns).toEqual([{ column_default: null, is_nullable: 'YES' }])
  })

  it('keeps it on each table that holds what an event holds', async () => {
    const triggers = await testDb.$queryRaw<{ table: string }[]>`
      SELECT c."relname" AS "table" FROM pg_trigger t JOIN pg_class c ON c."oid" = t."tgrelid"
      JOIN pg_proc p ON p."oid" = t."tgfoid"
      WHERE p."proname" = 'event_content_changed' AND NOT t."tgisinternal" ORDER BY c."relname"`
    expect(triggers.map(row => row.table)).toEqual([
      'Event',
      'EventAudience',
      'EventFieldValue',
      'Item',
      'ItemAllowedRole',
      'ItemRoom',
      'Schedule',
      'ScheduleRoom',
    ])
  })

  // The trigger watches the columns a person changes: an allow-list, so a column added later would go unwatched, the
  // unsafe way. Every column is either watched or named here as not a person's change; one added fails until decided.
  // « Event » is watched for its own « restricted » alone: its other columns are not what it holds.
  it('watches every column of the seven tables a person changes, and names the others', async () => {
    const UNWATCHED: Record<string, string[]> = {
      EventAudience: ['congregationId', 'createdAt', 'eventKindId', 'id', 'recurrenceRuleId'],
      EventFieldValue: ['congregationId', 'createdAt', 'eventId', 'id', 'updatedAt'],
      Item: [
        'congregationId',
        'createdAt',
        'eventId',
        'hasConflict',
        'id',
        'legacyPartId',
        'legacyServiceId',
        'presetId',
        'templateItemId',
        'updatedAt',
      ],
      ItemAllowedRole: ['congregationId'],
      ItemRoom: ['congregationId', 'createdAt', 'hasConflict', 'id', 'updatedAt'],
      // workbookFilledAt: written only by a workbook apply, which also writes the items (so it marks the event itself).
      Schedule: ['congregationId', 'createdAt', 'eventId', 'id', 'scheduleTemplateId', 'updatedAt', 'workbookFilledAt'],
      ScheduleRoom: ['congregationId', 'createdAt', 'id', 'updatedAt'],
    }
    const columns = await testDb.$queryRaw<{ table: string; column: string }[]>`
      SELECT "table_name" AS "table", "column_name" AS "column" FROM information_schema.columns
      WHERE "table_name" IN ('Item', 'ItemRoom', 'ItemAllowedRole', 'Schedule', 'ScheduleRoom', 'EventFieldValue',
        'EventAudience')`
    const triggers = await testDb.$queryRaw<{ table: string; definition: string }[]>`
      SELECT c."relname" AS "table", pg_get_triggerdef(t."oid") AS "definition"
      FROM pg_trigger t JOIN pg_class c ON c."oid" = t."tgrelid" JOIN pg_proc p ON p."oid" = t."tgfoid"
      WHERE p."proname" = 'event_content_changed' AND NOT t."tgisinternal"`
    const watched = new Map(
      triggers.map(({ table, definition }) => [
        table,
        new Set((UPDATE_OF.exec(definition)?.[1] ?? '').split(',').map(column => column.trim().replaceAll('"', ''))),
      ]),
    )
    const undecided = columns
      .filter(({ table, column }) => !watched.get(table)?.has(column) && !UNWATCHED[table]?.includes(column))
      .map(({ table, column }) => `${table}.${column}`)
    const both = columns
      .filter(({ table, column }) => watched.get(table)?.has(column) && UNWATCHED[table]?.includes(column))
      .map(({ table, column }) => `${table}.${column}`)
    expect({ undecided, both }).toEqual({ undecided: [], both: [] })
    // Rows added and removed mark it too: a trigger re-created without them would pass the column check above.
    for (const { table, definition } of triggers) {
      if (table === 'Event') expect(definition).toMatch(OWN_MARK)
      else expect(definition, table).toMatch(EVERY_WRITE)
    }
  })

  describe('the backfill', () => {
    /** A mark the backfill could not have written: one it keeps proves it only fills the unset ones. */
    const SENTINEL = new Date('2020-01-01T00:00:00Z')

    // Built before the file runs, each mark then cleared: the state before the migration.
    const backfill = () => {
      const ids: Record<string, number> = {}
      const read = (markedAt: Fixture['markedAt']) =>
        Promise.all(Object.entries(ids).map(async ([name, id]) => [name, await markedAt(id)] as const)).then(
          Object.fromEntries,
        )
      return migrated(
        async (tx, { markedAt }) => {
          const first = await read(markedAt)
          // A second run in the same transaction would stamp the same time: a sentinel tells a kept mark apart.
          await tx.event.update({ where: { id: ids.withItem }, data: { contentChangedAt: SENTINEL } })
          await tx.$executeRawUnsafe(SQL)
          return { first, again: await read(markedAt) }
        },
        async (tx, { congregationId, kindId, fresh }) => {
          ids.empty = await fresh()
          ids.withItem = await fresh()
          ids.withAnswer = await fresh()
          ids.withEmptySchedule = await fresh()
          await tx.item.create({
            data: {
              name: 'Lecture',
              eventId: ids.withItem,
              scheduleId: await programmeOf(tx, congregationId, ids.withItem),
              congregationId,
            } as never,
          })
          const field = await tx.eventKindField.create({
            data: { eventKindId: kindId, name: 'Lieu', type: 'text', congregationId },
          })
          await tx.eventFieldValue.create({
            data: { eventId: ids.withAnswer, fieldId: field.id, value: 'Salle B', congregationId },
          })
          await tx.schedule.create({
            data: { eventId: ids.withEmptySchedule, kind: 'duty', key: 'duties', congregationId },
          })
          await tx.event.updateMany({ where: { congregationId }, data: { contentChangedAt: null } })
        },
      )
    }

    it('marks the events already holding something, and leaves those holding nothing unset', async () => {
      const { first } = await backfill()
      expect(first.empty).toBeNull()
      expect(first.withItem).toBeInstanceOf(Date)
      expect(first.withAnswer).toBeInstanceOf(Date)
      // The job has never given an event a schedule: one left without items came from a person.
      expect(first.withEmptySchedule).toBeInstanceOf(Date)
    })

    it('is safe to run again: an event keeps its mark, an unset one stays unset', async () => {
      const { first, again } = await backfill()
      expect(again).toEqual({ ...first, withItem: SENTINEL })
    })
  })

  describe('a person’s change marks the event', () => {
    const cases: [string, (tx: Tx, f: Fixture, eventId: number) => Promise<void>][] = [
      [
        'an item added',
        async (tx, { congregationId }, eventId) => {
          await tx.item.create({
            data: { eventId, scheduleId: await programmeOf(tx, congregationId, eventId), congregationId } as never,
          })
        },
      ],
      [
        'an item’s assignee',
        async (tx, { congregationId }, eventId) => {
          const item = await unmarkedItem(tx, congregationId, eventId)
          const member = await tx.member.create({ data: { firstname: 'Paul', lastname: 'Martin', congregationId } })
          await tx.item.update({ where: { id: item }, data: { assigneeId: member.id } })
        },
      ],
      [
        'an item’s topic',
        async (tx, { congregationId }, eventId) => {
          const item = await unmarkedItem(tx, congregationId, eventId)
          await tx.item.update({ where: { id: item }, data: { topic: 'Ce que dit la Bible' } })
        },
      ],
      [
        'an item removed',
        async (tx, { congregationId }, eventId) => {
          const item = await unmarkedItem(tx, congregationId, eventId)
          await tx.item.delete({ where: { id: item } })
        },
      ],
      [
        'who may take an item',
        async (tx, { congregationId }, eventId) => {
          const item = await unmarkedItem(tx, congregationId, eventId)
          const role = await tx.role.create({ data: { key: `role-${eventId}`, congregationId } })
          await tx.itemAllowedRole.create({ data: { itemId: item, roleId: role.id, slot: 'main', congregationId } })
        },
      ],
      [
        'a schedule added',
        (tx, { congregationId }, eventId) =>
          tx.schedule.create({ data: { eventId, kind: 'duty', key: 'duties', congregationId } }).then(),
      ],
      [
        'a schedule renamed',
        async (tx, { congregationId }, eventId) => {
          const schedule = await unmarkedSchedule(tx, congregationId, eventId)
          await tx.schedule.update({ where: { id: schedule }, data: { name: 'Accueil' } })
        },
      ],
      [
        'a schedule published',
        async (tx, { congregationId }, eventId) => {
          const schedule = await unmarkedSchedule(tx, congregationId, eventId)
          await tx.schedule.update({ where: { id: schedule }, data: { status: 'published' } })
        },
      ],
      [
        'a schedule removed',
        async (tx, { congregationId }, eventId) => {
          const schedule = await unmarkedSchedule(tx, congregationId, eventId)
          await tx.schedule.delete({ where: { id: schedule } })
        },
      ],
      [
        'a room added to a schedule',
        async (tx, { congregationId }, eventId) => {
          const schedule = await unmarkedSchedule(tx, congregationId, eventId)
          await tx.scheduleRoom.create({ data: { scheduleId: schedule, name: 'Salle B', congregationId } })
        },
      ],
      [
        'someone in an item’s room',
        async (tx, { congregationId }, eventId) => {
          const room = await unmarkedItemRoom(tx, congregationId, eventId)
          const member = await tx.member.create({ data: { firstname: 'Marc', lastname: 'Dupont', congregationId } })
          await tx.itemRoom.update({ where: { id: room }, data: { assigneeId: member.id } })
        },
      ],
      [
        'an answer to the kind’s question',
        async (tx, { congregationId, kindId }, eventId) => {
          const field = await tx.eventKindField.create({
            data: { eventKindId: kindId, name: `Lieu ${eventId}`, type: 'text', congregationId },
          })
          await tx.eventFieldValue.create({ data: { eventId, fieldId: field.id, value: 'Salle B', congregationId } })
        },
      ],
      [
        'an answer changed',
        async (tx, fixture, eventId) => {
          const answer = await unmarkedAnswer(tx, fixture, eventId, 'text')
          await tx.eventFieldValue.update({ where: { id: answer.id }, data: { value: 'Salle C' } })
        },
      ],
      [
        'who may take an item, its slot changed',
        async (tx, { congregationId }, eventId) => {
          const { item, roleId } = await unmarkedAllowedRole(tx, congregationId, eventId)
          await tx.itemAllowedRole.update({
            where: { itemId_roleId_slot: { itemId: item, roleId, slot: 'main' } },
            data: { slot: 'second' },
          })
        },
      ],
      [
        'someone’s row in a room removed',
        async (tx, { congregationId }, eventId) => {
          const room = await unmarkedItemRoom(tx, congregationId, eventId)
          await tx.itemRoom.delete({ where: { id: room } })
        },
      ],
      [
        'a room renamed',
        async (tx, { congregationId }, eventId) => {
          const room = await unmarkedScheduleRoom(tx, congregationId, eventId)
          await tx.scheduleRoom.update({ where: { id: room }, data: { name: 'Salle B' } })
        },
      ],
      [
        'a room removed',
        async (tx, { congregationId }, eventId) => {
          const room = await unmarkedScheduleRoom(tx, congregationId, eventId)
          await tx.scheduleRoom.delete({ where: { id: room } })
        },
      ],
      // The person's twin of each row-gone check: the same deletion or clearing, the row it followed still there.
      [
        'who may take an item, removed while the role stays',
        async (tx, { congregationId }, eventId) => {
          const { item, roleId } = await unmarkedAllowedRole(tx, congregationId, eventId)
          await tx.itemAllowedRole.delete({ where: { itemId_roleId_slot: { itemId: item, roleId, slot: 'main' } } })
        },
      ],
      [
        'an answer cleared while its question stays',
        async (tx, fixture, eventId) => {
          const answer = await unmarkedAnswer(tx, fixture, eventId, 'text')
          await tx.eventFieldValue.delete({ where: { id: answer.id } })
        },
      ],
      [
        'a person answer cleared while the person stays',
        async (tx, fixture, eventId) => {
          const answer = await unmarkedAnswer(tx, fixture, eventId, 'person')
          await tx.eventFieldValue.delete({ where: { id: answer.id } })
        },
      ],
      ...(['assigneeId', 'assistantId', 'externalSpeakerId', 'assigneeGroupId'] as const).map(
        column =>
          [
            `an item’s ${column} cleared while it stays`,
            async (tx: Tx, { congregationId }: Fixture, eventId: number) => {
              const item = await unmarkedItemHolding(tx, congregationId, eventId, column === 'assigneeGroupId')
              await tx.item.update({ where: { id: item }, data: { [column]: null } })
            },
          ] as [string, (tx: Tx, f: Fixture, eventId: number) => Promise<void>],
      ),
      ...(['assigneeId', 'assistantId', 'externalSpeakerId'] as const).map(
        column =>
          [
            `someone’s ${column} in a room cleared while they stay`,
            async (tx: Tx, { congregationId }: Fixture, eventId: number) => {
              const room = await unmarkedItemRoomHolding(tx, congregationId, eventId)
              await tx.itemRoom.update({ where: { id: room }, data: { [column]: null } })
            },
          ] as [string, (tx: Tx, f: Fixture, eventId: number) => Promise<void>],
      ),
    ]

    for (const [name, change] of cases) {
      it(name, async () => {
        const outcome = await migrated(async (tx, fixture) => {
          const eventId = await fixture.fresh()
          const before = await fixture.markedAt(eventId)
          await change(tx, fixture, eventId)
          return { before, after: await fixture.markedAt(eventId) }
        })
        expect(outcome.before).toBeNull()
        expect(outcome.after).toBeInstanceOf(Date)
      })
    }

    it('keeps the first change’s mark: a later one leaves it as it is', async () => {
      const first = new Date('2020-01-01T00:00:00Z')
      const kept = await migrated(async (tx, fixture) => {
        const eventId = await fixture.fresh()
        await tx.event.update({ where: { id: eventId }, data: { contentChangedAt: first } })
        await tx.item.create({
          data: {
            eventId,
            scheduleId: await programmeOf(tx, fixture.congregationId, eventId),
            congregationId: fixture.congregationId,
          } as never,
        })
        return fixture.markedAt(eventId)
      })
      expect(kept).toEqual(first)
    })
  })

  describe('what is not a person’s change leaves it unset', () => {
    it('a conflict flag or a timestamp touched', async () => {
      const marked = await migrated(async (tx, fixture) => {
        const eventId = await fixture.fresh()
        const item = await unmarkedItem(tx, fixture.congregationId, eventId)
        await tx.item.update({ where: { id: item }, data: { hasConflict: true } })
        await tx.item.update({ where: { id: item }, data: { updatedAt: new Date() } })
        const room = await unmarkedItemRoom(tx, fixture.congregationId, eventId)
        await tx.itemRoom.update({ where: { id: room }, data: { hasConflict: true } })
        return fixture.markedAt(eventId)
      })
      expect(marked).toBeNull()
    })

    // A row deleted elsewhere reaching these tables, one of each: a preset (an unwatched SET NULL), a role, a kind's
    // question, a person (an answer, an assignee and an assistant, on an item and in a room), a speaker (on an item and
    // in a room), a group. The catalog guard below lists every such key.
    it('a SET NULL or a cascade from deleting a row elsewhere', async () => {
      const marked = await migrated(async (tx, fixture) => {
        const { congregationId, kindId } = fixture
        const eventId = await fixture.fresh()
        const preset = await tx.partPreset.create({ data: { key: `preset-${eventId}`, congregationId } })
        const role = await tx.role.create({ data: { key: `role-${eventId}`, congregationId } })
        const field = await tx.eventKindField.create({
          data: { eventKindId: kindId, name: 'Lieu', type: 'text', congregationId },
        })
        const personField = await tx.eventKindField.create({
          data: { eventKindId: kindId, name: 'Conducteur', type: 'person', congregationId },
        })
        const person = await tx.member.create({ data: { firstname: 'Luc', lastname: 'Petit', congregationId } })
        const assignee = await tx.member.create({ data: { firstname: 'Paul', lastname: 'Roux', congregationId } })
        const assistant = await tx.member.create({ data: { firstname: 'Marc', lastname: 'Blanc', congregationId } })
        const overseer = await tx.member.create({ data: { firstname: 'Jean', lastname: 'Leroy', congregationId } })
        const group = await tx.publisherGroup.create({
          data: { name: 'Groupe 1', adress: '', responsibleId: overseer.id, congregationId },
        })
        const speaker = await tx.externalSpeaker.create({ data: { name: 'Frère Durand', congregationId } })
        await systemWrite(tx, async () => {
          const scheduleId = await programmeOf(tx, congregationId, eventId)
          const item = await tx.item.create({
            data: { eventId, scheduleId, presetId: preset.id, externalSpeakerId: speaker.id, congregationId } as never,
          })
          await tx.item.create({
            data: { eventId, scheduleId, allowsGroup: true, assigneeGroupId: group.id, congregationId } as never,
          })
          await tx.item.create({
            data: { eventId, scheduleId, assigneeId: assignee.id, assistantId: assistant.id, congregationId } as never,
          })
          await tx.itemAllowedRole.create({ data: { itemId: item.id, roleId: role.id, slot: 'main', congregationId } })
          await tx.eventFieldValue.create({ data: { eventId, fieldId: field.id, value: 'Salle B', congregationId } })
          await tx.eventFieldValue.create({
            data: { eventId, fieldId: personField.id, memberId: person.id, congregationId },
          })
        })
        const room = await unmarkedItemRoom(tx, congregationId, eventId)
        const roomSpeaker = await tx.externalSpeaker.create({ data: { name: 'Frère Moreau', congregationId } })
        await systemWrite(tx, () =>
          tx.itemRoom
            .update({
              where: { id: room },
              data: { assigneeId: assignee.id, assistantId: assistant.id, externalSpeakerId: roomSpeaker.id },
            })
            .then(),
        )
        await tx.partPreset.delete({ where: { id: preset.id } })
        await tx.role.delete({ where: { id: role.id } })
        await tx.eventKindField.delete({ where: { id: field.id } })
        await tx.member.delete({ where: { id: person.id } })
        await tx.member.deleteMany({ where: { id: { in: [assignee.id, assistant.id] } } })
        await tx.externalSpeaker.deleteMany({ where: { id: { in: [speaker.id, roomSpeaker.id] } } })
        await tx.publisherGroup.delete({ where: { id: group.id } })
        return fixture.markedAt(eventId)
      })
      expect(marked).toBeNull()
    })

    it('covers every foreign key that cascades into these tables or sets one of their columns to null', async () => {
      // Read from the catalog: a key added later fails here until the trigger is checked against it.
      const keys = await testDb.$queryRaw<{ key: string }[]>`
        SELECT tc."table_name" || '.' || kcu."column_name" || ' ' || rc."delete_rule" AS "key"
        FROM information_schema.table_constraints tc
        JOIN information_schema.referential_constraints rc ON rc."constraint_name" = tc."constraint_name"
        JOIN information_schema.key_column_usage kcu ON kcu."constraint_name" = tc."constraint_name"
        WHERE tc."constraint_type" = 'FOREIGN KEY' AND rc."delete_rule" IN ('CASCADE', 'SET NULL')
          AND tc."table_name" IN ('Item', 'ItemRoom', 'ItemAllowedRole', 'Schedule', 'ScheduleRoom', 'EventFieldValue',
            'EventAudience')
          AND kcu."column_name" <> 'congregationId'
        ORDER BY 1`
      // How each is handled — gone: told apart by the row it followed being gone; lookup: its event, or the schedule or
      // item it reaches its event through, goes with it, so no event is found; unwatched: not a column the trigger
      // watches; marked: the schedule or room it follows is a person's own deletion, which marks the event already.
      expect(keys.map(row => row.key)).toEqual([
        'EventAudience.eventId CASCADE', // lookup
        'EventAudience.eventKindId CASCADE', // no event's: a kind's row
        'EventAudience.groupId CASCADE', // gone
        'EventAudience.memberId CASCADE', // gone
        'EventAudience.recurrenceRuleId CASCADE', // no event's: a repetition's row
        'EventAudience.roleId CASCADE', // gone
        'EventFieldValue.eventId CASCADE', // lookup
        'EventFieldValue.fieldId CASCADE', // gone
        'EventFieldValue.memberId CASCADE', // gone
        'Item.assigneeGroupId SET NULL', // gone
        'Item.assigneeId SET NULL', // gone
        'Item.assistantId SET NULL', // gone
        'Item.eventId CASCADE', // lookup
        'Item.eventId CASCADE', // marked: a schedule removed (the composite key's other column)
        'Item.externalSpeakerId SET NULL', // gone
        'Item.presetId SET NULL', // unwatched
        'Item.scheduleId CASCADE', // marked: a schedule removed
        'Item.templateItemId SET NULL', // unwatched
        'ItemAllowedRole.itemId CASCADE', // lookup
        'ItemAllowedRole.roleId CASCADE', // gone
        'ItemRoom.assigneeId SET NULL', // gone
        'ItemRoom.assistantId SET NULL', // gone
        'ItemRoom.externalSpeakerId SET NULL', // gone
        'ItemRoom.itemId CASCADE', // lookup
        'ItemRoom.roomId CASCADE', // marked: a room removed
        'Schedule.eventId CASCADE', // lookup
        'Schedule.scheduleTemplateId SET NULL', // unwatched
        'ScheduleRoom.scheduleId CASCADE', // lookup
      ])
    })

    it('the system’s own writes, while it says so', async () => {
      const outcome = await migrated(async (tx, fixture) => {
        const eventId = await fixture.fresh()
        await systemWrite(tx, async () => {
          const schedule = await tx.schedule.create({
            data: { eventId, kind: 'duty', key: 'duties', congregationId: fixture.congregationId },
          })
          await tx.item.create({
            data: { eventId, scheduleId: schedule.id, congregationId: fixture.congregationId } as never,
          })
        })
        const during = await fixture.markedAt(eventId)
        // Once it stops saying so, a person's change marks it again.
        await tx.item.create({
          data: {
            eventId,
            scheduleId: await programmeOf(tx, fixture.congregationId, eventId),
            congregationId: fixture.congregationId,
          } as never,
        })
        return { during, after: await fixture.markedAt(eventId) }
      })
      expect(outcome.during).toBeNull()
      expect(outcome.after).toBeInstanceOf(Date)
    })

    it('moving the event, and deleting it with what it holds', async () => {
      const outcome = await migrated(async (tx, fixture) => {
        const moved = await fixture.fresh()
        await tx.event.update({ where: { id: moved }, data: { startDate: new Date('2027-01-08T18:00:00Z') } })
        const deleted = await fixture.fresh()
        await systemWrite(tx, () => unmarkedItemRoom(tx, fixture.congregationId, deleted).then())
        await tx.event.delete({ where: { id: deleted } })
        return { moved: await fixture.markedAt(moved), gone: await tx.event.count({ where: { id: deleted } }) }
      })
      expect(outcome).toEqual({ moved: null, gone: 0 })
    })
  })
})

/** Runs `fn` as the system's own writes of an event's content, then stops saying so. */
async function systemWrite(tx: Tx, fn: () => Promise<void>) {
  await tx.$executeRawUnsafe(`SET LOCAL app.system_content = 'on'`)
  await fn()
  await tx.$executeRawUnsafe(`SET LOCAL app.system_content = ''`)
}

/** An item of the event written as the system does, so it leaves the event unmarked. */
async function unmarkedItem(tx: Tx, congregationId: number, eventId: number): Promise<number> {
  let id = 0
  await systemWrite(tx, async () => {
    id = (
      await tx.item.create({
        data: {
          name: 'Lecture',
          eventId,
          scheduleId: await programmeOf(tx, congregationId, eventId),
          congregationId,
        } as never,
      })
    ).id
  })
  return id
}

async function unmarkedSchedule(tx: Tx, congregationId: number, eventId: number): Promise<number> {
  let id = 0
  await systemWrite(tx, async () => {
    id = (await tx.schedule.create({ data: { eventId, kind: 'duty', key: 'duties', congregationId } })).id
  })
  return id
}

/**
 * An item of the event's programme with its row in the main room, written as the system does: the database gives a new
 * programme its main room (Schedule_rooms), and a part in it its row (Item_room).
 */
async function unmarkedItemRoom(tx: Tx, congregationId: number, eventId: number): Promise<number> {
  let id = 0
  await systemWrite(tx, async () => {
    // The event's programme, made when it has none: an event holds one programme schedule at most.
    const scheduleId = await programmeOf(tx, congregationId, eventId)
    const item = await tx.item.create({ data: { name: 'Lecture', eventId, scheduleId, congregationId } })
    id = (await tx.itemRoom.findFirstOrThrow({ where: { itemId: item.id }, select: { id: true } })).id
  })
  return id
}

/** A schedule room of the event, written as the system does: the main room the database gives a new programme. */
async function unmarkedScheduleRoom(tx: Tx, congregationId: number, eventId: number): Promise<number> {
  let id = 0
  await systemWrite(tx, async () => {
    const schedule = await tx.schedule.create({
      data: { eventId, kind: 'programme', key: 'programme', congregationId },
    })
    id = (await tx.scheduleRoom.findFirstOrThrow({ where: { scheduleId: schedule.id }, select: { id: true } })).id
  })
  return id
}

/** Who may take an item of the event, written as the system does. */
async function unmarkedAllowedRole(tx: Tx, congregationId: number, eventId: number) {
  const item = await unmarkedItem(tx, congregationId, eventId)
  const role = await tx.role.create({ data: { key: `role-${eventId}`, congregationId } })
  await systemWrite(tx, () =>
    tx.itemAllowedRole.create({ data: { itemId: item, roleId: role.id, slot: 'main', congregationId } }).then(),
  )
  return { item, roleId: role.id }
}

/** An answer of the event to a question of its kind, written as the system does. */
async function unmarkedAnswer(tx: Tx, { congregationId, kindId }: Fixture, eventId: number, type: 'text' | 'person') {
  const field = await tx.eventKindField.create({
    data: { eventKindId: kindId, name: `${type} ${eventId}`, type, congregationId },
  })
  const member =
    type === 'person' ? await tx.member.create({ data: { firstname: 'Luc', lastname: 'Petit', congregationId } }) : null
  let answer = { id: 0 }
  await systemWrite(tx, async () => {
    answer = await tx.eventFieldValue.create({
      data: {
        eventId,
        fieldId: field.id,
        value: type === 'text' ? 'Salle B' : '',
        memberId: member?.id ?? null,
        congregationId,
      },
    })
  })
  return answer
}

/**
 * An item of the event written as the system does, holding a group, or else an assignee, an assistant and a speaker: a
 * person, a group and a text never hold one item together (Item_assignee_check).
 */
async function unmarkedItemHolding(tx: Tx, congregationId: number, eventId: number, byGroup: boolean): Promise<number> {
  const { assignee, assistant, speaker, group } = await holders(tx, congregationId, eventId)
  let id = 0
  await systemWrite(tx, async () => {
    const held = byGroup
      ? { allowsGroup: true, assigneeGroupId: group }
      : { assigneeId: assignee, assistantId: assistant, externalSpeakerId: speaker }
    id = (
      await tx.item.create({
        data: { eventId, scheduleId: await programmeOf(tx, congregationId, eventId), ...held, congregationId } as never,
      })
    ).id
  })
  return id
}

/** An item's row in a room holding an assignee, an assistant and a speaker, written as the system does. */
async function unmarkedItemRoomHolding(tx: Tx, congregationId: number, eventId: number): Promise<number> {
  const { assignee, assistant, speaker } = await holders(tx, congregationId, eventId)
  const room = await unmarkedItemRoom(tx, congregationId, eventId)
  await systemWrite(tx, () =>
    tx.itemRoom
      .update({
        where: { id: room },
        data: { assigneeId: assignee, assistantId: assistant, externalSpeakerId: speaker },
      })
      .then(),
  )
  return room
}

/** People, a speaker and a group to hold an item. */
async function holders(tx: Tx, congregationId: number, eventId: number) {
  const person = (firstname: string) =>
    tx.member.create({ data: { firstname, lastname: `${eventId}`, congregationId } }).then(member => member.id)
  const assignee = await person('Paul')
  const assistant = await person('Marc')
  const overseer = await person('Jean')
  const speaker = (await tx.externalSpeaker.create({ data: { name: 'Frère Durand', congregationId } })).id
  const group = (
    await tx.publisherGroup.create({
      data: { name: `Groupe ${eventId}`, adress: '', responsibleId: overseer, congregationId },
    })
  ).id
  return { assignee, assistant, speaker, group }
}
