import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// « Salles de cette réunion » (design « TourA-Salles-Planning », decided 2026-11-28): a room renamed for one meeting
// only, and a room taken out of one meeting, out of all its parts at once, freeing who held it. The main room is
// neither. On the rooms fixture (Paul holds the main room of its part, Marc « Salle B »), rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')
const { renameMeetingRoom, removeMeetingRoom } = await import('./meeting-rooms.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface World {
  db: TransactionClient
  congregationId: number
  actorId: number
  marc: number
  seeded: Awaited<ReturnType<typeof seedMeetingsInRooms>>
  /** A meeting's rooms: its main room and « Salle B ». */
  roomsOf: (eventId: number) => Promise<{ main: number; b: number; scheduleId: number }>
}

async function inWorld<T>(run: (world: World) => Promise<T>): Promise<T> {
  let out: { value: T } | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `meeting-room-block-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await seedDefaultTemplates(db, congregationId, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        await syncTemplateScheduleTemplates(db, kind.id, congregationId)
        const person = async (firstname: string) =>
          (await tx.member.create({ data: { firstname, lastname: 'TEST', congregationId } })).id
        const paul = await person('Paul')
        const marc = await person('Marc')
        const seeded = await seedMeetingsInRooms(
          db,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [paul, marc] },
          { congregationId, actorId },
        )
        const roomsOf = async (eventId: number) => {
          const rooms = await tx.scheduleRoom.findMany({ where: { schedule: { eventId, kind: 'programme' } } })
          const main = rooms.find(room => room.key === 'main')
          const b = rooms.find(room => room.name === 'Salle B')
          if (main == null || b == null) throw new Error('rooms missing')
          return { main: main.id, b: b.id, scheduleId: main.scheduleId }
        }
        out = { value: await run({ db, congregationId, actorId, marc, seeded, roomsOf }) }
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out.value
}

describe('renameMeetingRoom', () => {
  it('renames a room on this meeting only: the template and the other meeting keep « Salle B »', async () => {
    const read = await inWorld(async world => {
      const rooms = await world.roomsOf(world.seeded.rows)
      const result = await renameMeetingRoom(
        world.db,
        { scheduleId: rooms.scheduleId, roomId: rooms.b },
        ' Salle 2 ',
        world.congregationId,
        world.actorId,
      )
      const names = async (eventId: number) =>
        (await world.db.scheduleRoom.findMany({ where: { schedule: { eventId } }, orderBy: { order: 'asc' } })).map(
          room => room.name,
        )
      const template = await world.db.scheduleTemplateRoom.count({ where: { name: 'Salle B' } })
      return { result, rows: await names(world.seeded.rows), copies: await names(world.seeded.copies), template }
    })
    expect(read.result).toEqual({ outcome: 'renamed' })
    expect(read.rows).toEqual(['Salle principale', 'Salle 2'])
    expect(read.copies).toContain('Salle B')
    expect(read.template).toBe(1)
  })

  it('refuses a name another room of the meeting has, whatever its case', async () => {
    const read = await inWorld(async world => {
      const rooms = await world.roomsOf(world.seeded.rows)
      await world.db.scheduleRoom.create({
        data: { name: 'Bibliothèque', order: 2, scheduleId: rooms.scheduleId, congregationId: world.congregationId },
      })
      return renameMeetingRoom(
        world.db,
        { scheduleId: rooms.scheduleId, roomId: rooms.b },
        'bibliothèque',
        world.congregationId,
        world.actorId,
      )
    })
    expect(read).toEqual({ outcome: 'taken' })
  })

  it('refuses the main room’s name too', async () => {
    const read = await inWorld(async world => {
      const rooms = await world.roomsOf(world.seeded.rows)
      return renameMeetingRoom(
        world.db,
        { scheduleId: rooms.scheduleId, roomId: rooms.b },
        'salle principale',
        world.congregationId,
        world.actorId,
      )
    })
    expect(read).toEqual({ outcome: 'taken' })
  })

  it('leaves the main room as it is, and finds no room of another congregation', async () => {
    const read = await inWorld(async world => {
      const rooms = await world.roomsOf(world.seeded.rows)
      return {
        main: await renameMeetingRoom(
          world.db,
          { scheduleId: rooms.scheduleId, roomId: rooms.main },
          'Auditorium',
          world.congregationId,
          world.actorId,
        ),
        foreign: await renameMeetingRoom(
          world.db,
          { scheduleId: rooms.scheduleId, roomId: rooms.b },
          'Salle 2',
          world.congregationId + 1,
          world.actorId,
        ),
      }
    })
    expect(read).toEqual({ main: { outcome: 'main' }, foreign: { outcome: 'not-found' } })
  })
})

describe('a room of another meeting', () => {
  it('is not found through this meeting’s programme', async () => {
    const read = await inWorld(async world => {
      const here = await world.roomsOf(world.seeded.rows)
      const there = await world.roomsOf(world.seeded.copies)
      const ref = { scheduleId: here.scheduleId, roomId: there.b }
      return {
        rename: await renameMeetingRoom(world.db, ref, 'Salle 2', world.congregationId, world.actorId),
        remove: await removeMeetingRoom(world.db, ref, world.congregationId, world.actorId),
      }
    })
    expect(read).toEqual({ rename: { outcome: 'not-found' }, remove: { outcome: 'not-found' } })
  })
})

describe('removeMeetingRoom', () => {
  it('takes a room out of every part of the meeting, freeing who held it, and the room goes', async () => {
    const read = await inWorld(async world => {
      const rooms = await world.roomsOf(world.seeded.rows)
      const result = await removeMeetingRoom(
        world.db,
        { scheduleId: rooms.scheduleId, roomId: rooms.b },
        world.congregationId,
        world.actorId,
      )
      const left = await world.db.scheduleRoom.count({ where: { scheduleId: rooms.scheduleId } })
      const parts = await world.db.item.count({
        where: { eventId: world.seeded.rows, schedule: { kind: 'programme' }, rooms: { none: {} } },
      })
      return { result, rooms: left, parts }
    })
    expect(read.result).toMatchObject({
      outcome: 'removed',
      freed: [
        {
          name: expect.any(String),
          rooms: [{ previousAssigneeId: expect.any(Number), room: { name: 'Salle B', isMain: false } }],
        },
      ],
    })
    expect(read.rooms).toBe(1)
    // Every part keeps a room: the one held in two keeps its main room.
    expect(read.parts).toBe(0)
  })

  it('takes an older meeting’s copy in that room away with it, freeing who held it', async () => {
    const read = await inWorld(async world => {
      const rooms = await world.roomsOf(world.seeded.copies)
      const result = await removeMeetingRoom(
        world.db,
        { scheduleId: rooms.scheduleId, roomId: rooms.b },
        world.congregationId,
        world.actorId,
      )
      const copies = await world.db.item.count({ where: { eventId: world.seeded.copies, track: 'Salle B' } })
      return { result, copies }
    })
    expect(read.result).toMatchObject({
      outcome: 'removed',
      freed: [{ rooms: [{ previousAssigneeId: expect.any(Number) }] }],
    })
    expect(read.copies).toBe(0)
  })

  it('keeps a part found in that room alone, moved to the main room with who holds it', async () => {
    const read = await inWorld(async world => {
      const rooms = await world.roomsOf(world.seeded.rows)
      const alone = await world.db.item.create({
        data: {
          name: 'Réunion des anciens',
          section: 'Vie chrétienne',
          track: 'Salle B',
          trackOrder: 2,
          order: 99,
          eventId: world.seeded.rows,
          scheduleId: rooms.scheduleId,
          assigneeId: world.marc,
          congregationId: world.congregationId,
        },
      })
      const result = await removeMeetingRoom(
        world.db,
        { scheduleId: rooms.scheduleId, roomId: rooms.b },
        world.congregationId,
        world.actorId,
      )
      const kept = await world.db.item.findFirst({
        where: { id: alone.id },
        select: { rooms: { select: { roomId: true, assigneeId: true } } },
      })
      return { result, kept, main: rooms.main }
    })
    expect(read.kept?.rooms).toEqual([{ roomId: read.main, assigneeId: expect.any(Number) }])
    // Still held, so nobody to tell about it: only the two-room part's « Salle B » freed Marc.
    expect(read.result).toMatchObject({ outcome: 'removed', freed: [{ rooms: [expect.anything()] }] })
    if (read.result.outcome === 'removed') expect(read.result.freed).toHaveLength(1)
  })

  it('never takes the main room away', async () => {
    const read = await inWorld(async world => {
      const rooms = await world.roomsOf(world.seeded.rows)
      return removeMeetingRoom(
        world.db,
        { scheduleId: rooms.scheduleId, roomId: rooms.main },
        world.congregationId,
        world.actorId,
      )
    })
    expect(read).toEqual({ outcome: 'main' })
  })
})
