import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// « Où » on one meeting's part (design « TourA-Salles-Planning », decided 2026-11-28): the rooms ticked are its rows,
// the main room always among them; a room it leaves frees who held it there, and a room no part is in any more leaves
// the meeting. A new room is the meeting's own, after the others. On the rooms fixture (Paul holds the main room of
// its part, Marc « Salle B »), in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')
const { setMeetingPartRooms } = await import('./meeting-part-rooms.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface World {
  db: TransactionClient
  congregationId: number
  actorId: number
  ids: { paul: number; marc: number }
  seeded: Awaited<ReturnType<typeof seedMeetingsInRooms>>
}

async function inWorld<T>(run: (world: World) => Promise<T>): Promise<T> {
  let out: { value: T } | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `meeting-rooms-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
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
        const ids = { paul: await person('Paul'), marc: await person('Marc') }
        const seeded = await seedMeetingsInRooms(
          db,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [ids.paul, ids.marc] },
          { congregationId, actorId },
        )
        out = { value: await run({ db, congregationId, actorId, ids, seeded }) }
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

/** The meeting's programme parts: the one held in two rooms, and a part in one room. */
async function partsOf(world: World, eventId: number) {
  const parts = await world.db.item.findMany({
    where: { eventId, schedule: { kind: 'programme' } },
    include: { rooms: true },
    orderBy: { order: 'asc' },
  })
  const inRooms = parts.find(part => part.rooms.length > 1)
  const oneRoom = parts.find(part => part.rooms.length === 1 && part.track === '')
  if (inRooms == null || oneRoom == null) throw new Error('fixture shapes missing')
  return { inRooms, oneRoom, scheduleId: inRooms.scheduleId as number }
}

/** A part's rooms by name (the main one as `main`), with who holds each; and the meeting's rooms. */
async function roomsOf(world: World, itemId: number, scheduleId: number) {
  const rows = await world.db.itemRoom.findMany({
    where: { itemId },
    include: { room: true },
    orderBy: { room: { order: 'asc' } },
  })
  const meeting = await world.db.scheduleRoom.findMany({ where: { scheduleId }, orderBy: { order: 'asc' } })
  const name = (room: { key: string | null; name: string | null }) => (room.key === 'main' ? 'main' : room.name)
  return {
    part: rows.map(row => [name(row.room), row.assigneeId]),
    meeting: meeting.map(room => [name(room), room.order]),
  }
}

describe('setMeetingPartRooms', () => {
  it('takes a part out of a room, freeing who held it, and the room leaves the meeting with its last part', async () => {
    const read = await inWorld(async world => {
      const { inRooms, scheduleId } = await partsOf(world, world.seeded.rows)
      const result = await setMeetingPartRooms(
        world.db,
        inRooms.id,
        { roomIds: [], newRooms: [] },
        world.congregationId,
        world.actorId,
      )
      return { result, rooms: await roomsOf(world, inRooms.id, scheduleId) }
    })
    expect(read.result).toMatchObject({ outcome: 'saved' })
    if (read.result.outcome !== 'saved') return
    expect(read.result.freed).toEqual([
      expect.objectContaining({ previousAssigneeId: expect.any(Number), room: { name: 'Salle B', isMain: false } }),
    ])
    expect(read.rooms.part).toEqual([['main', expect.any(Number)]])
    expect(read.rooms.meeting).toEqual([['main', 0]])
  })

  it('holds a part for everyone in another room too, nobody there yet, and frees nobody', async () => {
    const read = await inWorld(async world => {
      const { oneRoom, scheduleId } = await partsOf(world, world.seeded.rows)
      const b = await world.db.scheduleRoom.findFirstOrThrow({ where: { scheduleId, name: 'Salle B' } })
      const result = await setMeetingPartRooms(
        world.db,
        oneRoom.id,
        { roomIds: [b.id], newRooms: [] },
        world.congregationId,
        world.actorId,
      )
      return { result, rooms: await roomsOf(world, oneRoom.id, scheduleId) }
    })
    expect(read.result).toEqual({ outcome: 'saved', freed: [] })
    expect(read.rooms.part).toEqual([
      ['main', null],
      ['Salle B', null],
    ])
  })

  it('makes a new room the meeting’s own, after its rooms, and holds the part there', async () => {
    const read = await inWorld(async world => {
      const { oneRoom, scheduleId } = await partsOf(world, world.seeded.rows)
      await setMeetingPartRooms(
        world.db,
        oneRoom.id,
        { roomIds: [], newRooms: [' Bibliothèque '] },
        world.congregationId,
        world.actorId,
      )
      return roomsOf(world, oneRoom.id, scheduleId)
    })
    expect(read.part).toEqual([
      ['main', null],
      ['Bibliothèque', null],
    ])
    expect(read.meeting).toEqual([
      ['main', 0],
      ['Salle B', 1],
      ['Bibliothèque', 2],
    ])
  })

  it('takes a new room named as one the meeting has, whatever its case and spaces, for that room', async () => {
    const read = await inWorld(async world => {
      const { oneRoom, scheduleId } = await partsOf(world, world.seeded.rows)
      await setMeetingPartRooms(
        world.db,
        oneRoom.id,
        { roomIds: [], newRooms: [' salle b'] },
        world.congregationId,
        world.actorId,
      )
      return roomsOf(world, oneRoom.id, scheduleId)
    })
    expect(read.part).toEqual([
      ['main', null],
      ['Salle B', null],
    ])
    expect(read.meeting).toEqual([
      ['main', 0],
      ['Salle B', 1],
    ])
  })

  it('refuses a room of another meeting, and writes nothing', async () => {
    const read = await inWorld(async world => {
      const { oneRoom, scheduleId } = await partsOf(world, world.seeded.rows)
      const other = await world.db.scheduleRoom.findFirstOrThrow({
        where: { schedule: { eventId: world.seeded.copies }, name: 'Salle B' },
      })
      const result = await setMeetingPartRooms(
        world.db,
        oneRoom.id,
        { roomIds: [other.id], newRooms: [] },
        world.congregationId,
        world.actorId,
      )
      return { result, rooms: await roomsOf(world, oneRoom.id, scheduleId) }
    })
    expect(read.result).toEqual({ outcome: 'foreign-room' })
    expect(read.rooms.part).toEqual([['main', null]])
  })

  it('leaves an older meeting’s copy as it is: its rooms are its copies until they are merged', async () => {
    const read = await inWorld(async world => {
      const copy = await world.db.item.findFirstOrThrow({
        where: { eventId: world.seeded.copies, track: 'Salle B' },
        include: { rooms: { include: { room: true } } },
      })
      const result = await setMeetingPartRooms(
        world.db,
        copy.id,
        { roomIds: [], newRooms: [] },
        world.congregationId,
        world.actorId,
      )
      const after = await world.db.itemRoom.findMany({ where: { itemId: copy.id }, include: { room: true } })
      return { result, before: copy.rooms.map(row => row.room.name), after: after.map(row => row.room.name) }
    })
    expect(read.result).toEqual({ outcome: 'copy' })
    expect(read.after).toEqual(read.before)
  })

  it('finds nothing for a part of another congregation', async () => {
    const read = await inWorld(async world => {
      const { oneRoom } = await partsOf(world, world.seeded.rows)
      return setMeetingPartRooms(
        world.db,
        oneRoom.id,
        { roomIds: [], newRooms: [] },
        world.congregationId + 1,
        world.actorId,
      )
    })
    expect(read).toEqual({ outcome: 'not-found' })
  })
})
