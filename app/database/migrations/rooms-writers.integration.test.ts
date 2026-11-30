import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// The Item_room trigger since 20261206090000_rooms_contract (R5; 20261204090000_rooms_writers before it): a part's
// people live on its rows, and a write of the item's people reaches none of them, whether the part is held in several
// rooms or in one; a part held in several never fails on its track. CI applies the migrations before the suite. On the rooms
// fixture's meeting with one item and a row per room (Paul in the main room, Marc in « Salle B »), rolled back.

const runtime = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')

class Rollback extends Error {}

const SEVERAL_ROOMS_RE = /held in several rooms/

afterAll(async () => {
  await runtime.$disconnect()
})

interface Fixture {
  tx: TransactionClient
  people: { paul: number; marc: number; jean: number }
  /** The part held in two rooms, its rows by room. */
  inRooms: { id: number; main: number; second: number }
  /** A part in one room, its one row. */
  oneRoom: { id: number; row: number }
}

async function inFixture<T>(fn: (fixture: Fixture) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await runtime.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `rooms-writers-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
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
        const seeded = await seedMeetingsInRooms(
          tx,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [people.paul, people.marc] },
          { congregationId, actorId },
        )
        const part = await tx.item.findFirstOrThrow({
          where: { eventId: seeded.rows, rooms: { some: { assigneeId: people.marc } } },
          select: { id: true, rooms: { select: { id: true, room: { select: { key: true } } } } },
        })
        const one = await tx.item.findFirstOrThrow({
          where: { eventId: seeded.rows, track: '', schedule: { kind: 'programme' }, id: { not: part.id } },
          select: { id: true, rooms: { select: { id: true } } },
          orderBy: { order: 'asc' },
        })
        const mainRow = part.rooms.find(row => row.room.key === 'main')?.id ?? 0
        const secondRow = part.rooms.find(row => row.room.key !== 'main')?.id ?? 0
        result = await fn({
          tx,
          people,
          inRooms: { id: part.id, main: mainRow, second: secondRow },
          oneRoom: { id: one.id, row: one.rooms[0]?.id ?? 0 },
        })
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return result as T
}

const peopleOf = (tx: TransactionClient, rowId: number) =>
  tx.itemRoom.findUniqueOrThrow({
    where: { id: rowId },
    select: { assigneeId: true, assistantId: true, externalSpeakerId: true, hasConflict: true },
  })

describe('a part with a row per room, written the old way', () => {
  it('leaves its rows as they are when its item is given a speaker (R5)', async () => {
    const read = await inFixture(async ({ tx, people, inRooms }) => {
      await tx.item.update({ where: { id: inRooms.id }, data: { assigneeId: people.jean } })
      return { main: await peopleOf(tx, inRooms.main), second: await peopleOf(tx, inRooms.second), people }
    })
    expect(read.main.assigneeId).toBe(read.people.paul)
    expect(read.second.assigneeId).toBe(read.people.marc)
  })

  it('flags no room when its item is flagged (R5)', async () => {
    const read = await inFixture(async ({ tx, people, inRooms }) => {
      await tx.item.update({ where: { id: inRooms.id }, data: { hasConflict: true } })
      return { main: await peopleOf(tx, inRooms.main), second: await peopleOf(tx, inRooms.second), people }
    })
    expect(read.main).toMatchObject({ assigneeId: read.people.paul, hasConflict: false })
    expect(read.second).toMatchObject({ assigneeId: read.people.marc, hasConflict: false })
  })

  it('takes a write of its track without failing, its rows where they were', async () => {
    const read = await inFixture(async ({ tx, inRooms }) => {
      await tx.item.update({ where: { id: inRooms.id }, data: { track: 'Salle C', trackOrder: 3 } })
      return tx.itemRoom.count({ where: { itemId: inRooms.id } })
    })
    expect(read).toBe(2)
  })
})

// No writer moves such a part to another meeting's programme: one that did would learn it here, rather than lose a
// room's person to a room name the target already holds.
describe('a part with a row per room, moved to another meeting', () => {
  it('is refused', async () => {
    const read = await inFixture(async ({ tx, inRooms }) => {
      const other = await tx.item.findFirstOrThrow({
        where: {
          id: { not: inRooms.id },
          schedule: { kind: 'programme' },
          event: { items: { none: { id: inRooms.id } } },
        },
        select: { eventId: true, scheduleId: true },
      })
      try {
        await tx.$executeRawUnsafe('SAVEPOINT move')
        await tx.$executeRawUnsafe(
          'UPDATE "Item" SET "scheduleId" = $1, "eventId" = $2 WHERE "id" = $3',
          other.scheduleId,
          other.eventId,
          inRooms.id,
        )
        return 'moved'
      } catch (error) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT move')
        return String(error)
      }
    })
    expect(read).toMatch(SEVERAL_ROOMS_RE)
  })

  it('is refused leaving its programme for its meeting’s services, its rooms’ people kept', async () => {
    const read = await inFixture(async ({ tx, inRooms }) => {
      const part = await tx.item.findUniqueOrThrow({ where: { id: inRooms.id }, select: { eventId: true } })
      const duties = await tx.schedule.findFirstOrThrow({ where: { eventId: part.eventId, kind: 'duty' } })
      let outcome = 'moved'
      try {
        await tx.$executeRawUnsafe('SAVEPOINT leave')
        await tx.$executeRawUnsafe('UPDATE "Item" SET "scheduleId" = $1 WHERE "id" = $2', duties.id, inRooms.id)
      } catch (error) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT leave')
        outcome = String(error)
      }
      return { outcome, rows: await tx.itemRoom.count({ where: { itemId: inRooms.id } }) }
    })
    expect(read.outcome).toMatch(SEVERAL_ROOMS_RE)
    expect(read.rows).toBe(2)
  })
})

describe('a part in one room', () => {
  it('keeps its row’s people when its item is written, and follows its track (R5)', async () => {
    const read = await inFixture(async ({ tx, people, oneRoom }) => {
      // The writer put Jean on the row; an item write of people or conflict leaves it.
      await tx.itemRoom.update({ where: { id: oneRoom.row }, data: { assigneeId: people.jean } })
      await tx.item.update({ where: { id: oneRoom.id }, data: { assigneeId: people.marc, hasConflict: true } })
      const row = await peopleOf(tx, oneRoom.row)
      // Its track still places its row: the main room by name.
      await tx.item.update({ where: { id: oneRoom.id }, data: { track: 'Salle B', trackOrder: 2 } })
      const moved = await tx.itemRoom.findFirstOrThrow({ where: { itemId: oneRoom.id }, include: { room: true } })
      return { row, people, movedTo: moved.room.name, movedPeople: moved.assigneeId }
    })
    expect(read.row).toMatchObject({ assigneeId: read.people.jean, hasConflict: false })
    expect(read.movedTo).toBe('Salle B')
    expect(read.movedPeople).toBe(read.people.jean)
  })
})
