import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// 20261206090000_rooms_contract (parallel rooms R5): a meeting part's people leave its item, its rows keeping them, and a
// duty keeps its own. The file's trigger is defined first, as the schema's owner (CI applies the same file); its data
// step runs inside each fixture, as the app (RLS on), rolled back.

const runtime = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 1, connectionTimeoutMillis: 5000 }),
})

const { clearPartPeopleOnItems, seedDefaultTemplates, syncTemplateScheduleTemplates } = await import(
  '~/features/events/index.server'
)

const SQL = readFileSync(join(import.meta.dirname, '20261206090000_rooms_contract', 'migration.sql'), 'utf8')
// Step 1, the trigger; step 2, a part's people leaving its item (one statement); step 3, the copies' sweep.
const TRIGGER = SQL.slice(0, SQL.indexOf('-- 2.'))
const CLEAR = SQL.slice(SQL.indexOf('-- 2.'), SQL.indexOf('-- 3.'))
  .replace(/^--.*$/gm, '')
  .trim()

class Rollback extends Error {}

/**
 * Programme items holding someone before the clearing: the fixture's two copies (Paul, Marc), the two-room part, the
 * one-room part, the renamed room's part, and the part without a row (kept).
 */
const HOLDING = 6

// The database's own trigger, put back afterwards: on one without this migration (another branch's), the file's would
// otherwise stay and fail that branch's suites.
let before: { fn: string; trigger: string } | undefined

beforeAll(async () => {
  const [found] = await owner.$queryRawUnsafe<{ fn: string; trigger: string }[]>(
    `SELECT pg_get_functiondef('"item_room"'::regproc) AS fn,
      (SELECT pg_get_triggerdef(t."oid") FROM pg_trigger t WHERE t."tgname" = 'Item_room') AS trigger`,
  )
  before = found
  await owner.$executeRawUnsafe(TRIGGER)
})

afterAll(async () => {
  if (before != null) {
    await owner.$executeRawUnsafe(before.fn)
    await owner.$executeRawUnsafe('DROP TRIGGER IF EXISTS "Item_room" ON "Item"')
    await owner.$executeRawUnsafe(before.trigger)
  }
  await runtime.$disconnect()
  await owner.$disconnect()
})

interface Read {
  cleared: number
  /** Programme items holding someone or a conflict before the clearing. */
  holding: number
  again: number
  /** A part without a row, Jean on its item: who it holds after the clearing, and after the restore's clear. */
  rowless: { afterClear: number | null; afterHelper: number | null; helperCleared: number }
  /** The one-room part's conflict, and whether its updatedAt moved. */
  oneRoomAfter: { hasConflict: boolean; touched: boolean }
  /** The part held in two rooms: its item's speaker, and its rows'. */
  inRooms: { item: number | null; rows: (number | null)[] }
  /** A part in one room whose item and row both said Jean, as before R4's writers. */
  oneRoom: { item: number | null; row: number | null }
  duty: number | null
  people: { paul: number; marc: number; jean: number; usher: number }
  /** A part in one room renamed for this meeting, its track still the old name: its room after, and the rooms. */
  renamed: { room: string | null; rooms: (string | null)[] }
}

let memo: Promise<Read> | undefined

function read(): Promise<Read> {
  memo ??= run()
  return memo
}

async function run(): Promise<Read> {
  let out: Read | undefined
  try {
    await runtime.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `rooms-contract-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await seedDefaultTemplates(tx, congregationId, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        await syncTemplateScheduleTemplates(tx, kind.id, congregationId)
        const person = async (firstname: string) =>
          (await tx.member.create({ data: { firstname, lastname: 'TEST', congregationId } })).id
        const people = { paul: await person('Paul'), marc: await person('Marc'), jean: await person('Jean') }
        const usher = await person('Usher')
        const seeded = await seedMeetingsInRooms(
          tx,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [people.paul, people.marc] },
          { congregationId, actorId },
        )
        const parts = await tx.item.findMany({
          where: { eventId: seeded.rows, schedule: { kind: 'programme' } },
          include: { rooms: { include: { room: true } } },
          orderBy: { order: 'asc' },
        })
        const inRooms = parts.find(part => part.rooms.length > 1)
        const oneRoom = parts.find(part => part.rooms.length === 1)
        const duty = await tx.item.findFirst({ where: { eventId: seeded.rows, schedule: { kind: 'duty' } } })
        if (inRooms == null || oneRoom == null || duty == null) throw new Error('fixture shapes missing')
        // A room renamed for this meeting (« Renommer pour cette réunion » writes the room, never the tracks): a part in it
        // alone, its track still « Salle B », held by Marc on its item too (#709 review).
        const lone = await tx.item.create({
          data: {
            name: 'Témoignage',
            section: 'Vie chrétienne',
            order: 80,
            track: 'Salle B',
            trackOrder: 2,
            eventId: seeded.rows,
            scheduleId: inRooms.scheduleId,
            congregationId,
          },
        })
        await tx.scheduleRoom.updateMany({
          where: { scheduleId: inRooms.scheduleId as number, name: 'Salle B' },
          data: { name: 'Salle 2' },
        })
        await tx.item.update({ where: { id: lone.id }, data: { assigneeId: people.marc } })
        // A part without a row (none is known): its people stay on its item, the only place they are (#709 review).
        const rowless = await tx.item.create({
          data: {
            name: 'Annonces',
            section: 'Vie chrétienne',
            order: 90,
            eventId: seeded.rows,
            scheduleId: inRooms.scheduleId,
            congregationId,
          },
        })
        await tx.itemRoom.deleteMany({ where: { itemId: rowless.id } })
        await tx.item.update({ where: { id: rowless.id }, data: { assigneeId: people.jean } })
        // As data from before R4's writers: people on the items too (the trigger no longer copies them to rows).
        await tx.item.update({ where: { id: inRooms.id }, data: { assigneeId: people.paul } })
        await tx.itemRoom.update({ where: { id: oneRoom.rooms[0]?.id }, data: { assigneeId: people.jean } })
        await tx.item.update({ where: { id: oneRoom.id }, data: { assigneeId: people.jean, hasConflict: true } })
        await tx.item.update({ where: { id: duty.id }, data: { assigneeId: usher } })

        // The fixture's own shape, so a change to it fails here, not as a broken guard.
        if ((await tx.itemRoom.count({ where: { itemId: rowless.id } })) !== 0)
          throw new Error('rowless part has a row')
        const holding = await tx.item.count({
          where: {
            schedule: { kind: 'programme' },
            OR: [
              { assigneeId: { not: null } },
              { assistantId: { not: null } },
              { externalSpeakerId: { not: null } },
              { hasConflict: true },
            ],
          },
        })
        const stampBefore = (await tx.item.findFirstOrThrow({ where: { id: oneRoom.id } })).updatedAt
        const cleared = await tx.$executeRawUnsafe(CLEAR)
        const again = await tx.$executeRawUnsafe(CLEAR)
        const rowlessAfterClear = (await tx.item.findFirstOrThrow({ where: { id: rowless.id } })).assigneeId
        const helperCleared = await clearPartPeopleOnItems(tx, congregationId)
        const rowlessAfterHelper = (await tx.item.findFirstOrThrow({ where: { id: rowless.id } })).assigneeId

        const itemOf = (id: number) =>
          tx.item.findFirstOrThrow({ where: { id }, select: { assigneeId: true, hasConflict: true } })
        const rowsOf = async (id: number) =>
          (await tx.itemRoom.findMany({ where: { itemId: id }, orderBy: { room: { order: 'asc' } } })).map(
            row => row.assigneeId,
          )
        const loneRow = await tx.itemRoom.findFirst({ where: { itemId: lone.id }, include: { room: true } })
        const meetingRooms = await tx.scheduleRoom.findMany({
          where: { scheduleId: inRooms.scheduleId as number },
          orderBy: { order: 'asc' },
        })
        const oneRoomItem = await tx.item.findFirstOrThrow({ where: { id: oneRoom.id } })
        out = {
          rowless: { afterClear: rowlessAfterClear, afterHelper: rowlessAfterHelper, helperCleared },
          holding,
          oneRoomAfter: {
            hasConflict: oneRoomItem.hasConflict,
            touched: oneRoomItem.updatedAt.getTime() !== stampBefore.getTime(),
          },
          renamed: { room: loneRow?.room.name ?? null, rooms: meetingRooms.map(room => room.name) },
          cleared,
          again,
          inRooms: { item: (await itemOf(inRooms.id)).assigneeId, rows: await rowsOf(inRooms.id) },
          oneRoom: { item: (await itemOf(oneRoom.id)).assigneeId, row: (await rowsOf(oneRoom.id))[0] ?? null },
          duty: (await itemOf(duty.id)).assigneeId,
          people: { ...people, usher },
        }
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

describe('rooms_contract', () => {
  it('takes a part’s people off its item and leaves them on its rows', async () => {
    const { inRooms, oneRoom, people } = await read()
    expect(inRooms).toEqual({ item: null, rows: [people.paul, people.marc] })
    expect(oneRoom).toEqual({ item: null, row: people.jean })
  })

  it('leaves a duty’s people on its item: it has no rows', async () => {
    const { duty, people } = await read()
    expect(duty).toBe(people.usher)
  })

  // Clearing a part's people places no room: a part whose track no longer names its room stays in it (#709 review).
  it('leaves a part in a room renamed for the meeting where it is, and makes no room of its old name', async () => {
    const { renamed } = await read()
    expect(renamed).toEqual({ room: 'Salle 2', rooms: ['Salle principale', 'Salle 2'] })
  })

  it('changes nothing the second time', async () => {
    const { cleared, holding, again } = await read()
    expect({ holding, cleared, again }).toEqual({ holding: HOLDING, cleared: HOLDING - 1, again: 0 })
  })

  it('leaves a part without a row its people, in the migration and in the restore’s clear', async () => {
    const { rowless, people } = await read()
    expect(rowless).toEqual({ afterClear: people.jean, afterHelper: people.jean, helperCleared: 0 })
  })

  it('clears a part’s conflict, and leaves its updatedAt: nothing a reader sees changes', async () => {
    expect((await read()).oneRoomAfter).toEqual({ hasConflict: false, touched: false })
  })

  it('defines the trigger before clearing, then sweeps the copies again', () => {
    expect(SQL.indexOf('CREATE OR REPLACE FUNCTION "item_room"')).toBeLessThan(SQL.indexOf('-- 2.'))
    expect(SQL.trim().endsWith('SELECT "merge_part_copies"();')).toBe(true)
  })
})
