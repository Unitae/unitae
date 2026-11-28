import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// The meeting page's rooms (parallel rooms R4, board « TourA-Salles-Reunion »): a part held in several rooms is one
// line, then a line per room with its people. Read alike on a meeting of copies (an item per room) and on the same
// meeting with one item and a row per room; the copies that join a part are named, for the page to show them once.
// Paul in the main room, Marc in « Salle B ». In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')
const { listEventPartRooms } = await import('./event-part-rooms.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

type Read = Awaited<ReturnType<typeof listEventPartRooms>>

async function read(): Promise<{
  copies: Read
  rows: Read
  ids: { copiesMain: number; copiesSecond: number; rowsMain: number }
}> {
  let out: { copies: Read; rows: Read; ids: { copiesMain: number; copiesSecond: number; rowsMain: number } } | undefined
  try {
    await testDb.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `part-rooms-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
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
        const seeded = await seedMeetingsInRooms(
          tx,
          {
            kindId: kind.id,
            days: ['2099-03-04', '2099-03-11'],
            speakers: [await person('Paul'), await person('Marc')],
          },
          { congregationId, actorId },
        )
        const copiesOf = await tx.item.findMany({
          where: { eventId: seeded.copies, name: seeded.partName, schedule: { kind: 'programme' } },
          orderBy: { trackOrder: 'asc' },
          select: { id: true },
        })
        const rowsMain = await tx.item.findFirstOrThrow({
          where: { eventId: seeded.rows, name: seeded.partName, schedule: { kind: 'programme' } },
          select: { id: true },
        })
        out = {
          copies: await listEventPartRooms(tx, seeded.copies, congregationId),
          rows: await listEventPartRooms(tx, seeded.rows, congregationId),
          ids: { copiesMain: copiesOf[0]?.id ?? 0, copiesSecond: copiesOf[1]?.id ?? 0, rowsMain: rowsMain.id },
        }
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

const shape = (rooms: Read['rooms'][number] | undefined) =>
  (rooms ?? []).map(room => ({ room: room.room, speaker: room.assignee?.firstname ?? null }))

describe('the meeting page’s rooms', () => {
  it('reads a part in two rooms as its rooms, in order, with their people, on both shapes', async () => {
    const { copies, rows, ids } = await read()
    const expected = [
      { room: 'Salle principale', speaker: 'Paul' },
      { room: 'Salle B', speaker: 'Marc' },
    ]
    expect(shape(copies.rooms[ids.copiesMain])).toEqual(expected)
    expect(shape(rows.rooms[ids.rowsMain])).toEqual(expected)
    // Only parts in several rooms are listed: a part for everyone reads as it always did.
    expect(Object.keys(copies.rooms)).toEqual([String(ids.copiesMain)])
    expect(Object.keys(rows.rooms)).toEqual([String(ids.rowsMain)])
  })

  it('names the copies that join a part, and each room the item and room to write', async () => {
    const { copies, rows, ids } = await read()
    expect(copies.joined).toEqual([ids.copiesSecond])
    expect(rows.joined).toEqual([])
    expect(copies.rooms[ids.copiesMain]?.map(room => room.itemId)).toEqual([ids.copiesMain, ids.copiesSecond])
    expect(rows.rooms[ids.rowsMain]?.map(room => room.itemId)).toEqual([ids.rowsMain, ids.rowsMain])
    expect(rows.rooms[ids.rowsMain]?.every(room => room.roomId != null)).toBe(true)
  })
})
