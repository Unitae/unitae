import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// Editing a meeting's part held in several rooms (parallel rooms R4, #701's review): its rooms are its rows, which a
// save of the part's « Salle » and its order cannot move, so the save keeps them and writes the rest. A part in one room
// still moves with its « Salle ». In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')
const { updatePartAssignment } = await import('./event-parts.server')
const { meetingPartPlaces } = await import('./event-part-rooms.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

type Saved = { track: string; trackOrder: number | null; durationMin: number | null; rooms: string[] }

type Out = { inRooms: Saved; oneRoom: Saved; held: string[] }

async function save(): Promise<Out> {
  let out: Out | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `part-edit-rooms-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await seedDefaultTemplates(db, congregationId, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        await syncTemplateScheduleTemplates(db, kind.id, congregationId)
        const seeded = await seedMeetingsInRooms(
          db,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [null, null] },
          { congregationId, actorId },
        )
        const parts = await tx.item.findMany({
          where: { eventId: seeded.rows, schedule: { kind: 'programme' } },
          include: { rooms: true },
          orderBy: { order: 'asc' },
        })
        const inRooms = parts.find(part => part.rooms.length > 1)
        const oneRoom = parts.find(part => part.rooms.length === 1)
        if (inRooms == null || oneRoom == null) throw new Error('fixture shapes missing')
        // Read before the edits, over both meetings: the copies meeting's parts are each in one room.
        const all = await tx.item.findMany({
          where: { eventId: { in: [seeded.rows, seeded.copies] }, schedule: { kind: 'programme' } },
          select: { id: true, name: true, eventId: true },
        })
        const places = await Promise.all(
          [
            inRooms.scheduleId,
            (await tx.item.findFirstOrThrow({ where: { eventId: seeded.copies, schedule: { kind: 'programme' } } }))
              .scheduleId,
          ].map(scheduleId => meetingPartPlaces(db, scheduleId, congregationId)),
        )
        const placeOf = (id: number) => places.map(each => each.parts[id]).find(each => each != null)
        const held = all
          .filter(item => (placeOf(item.id)?.roomIds.length ?? 0) > 1 && placeOf(item.id)?.copy === false)
          .map(item => `${item.name}@${item.eventId === seeded.rows ? 'rows' : 'copies'}`)
        const edit = (part: (typeof parts)[number]) =>
          updatePartAssignment(
            db,
            part.id,
            {
              name: part.name,
              section: part.section,
              track: 'Ailleurs',
              trackOrder: 5,
              order: part.order,
              durationMin: 7,
              allowExternalSpeaker: part.allowExternalSpeaker,
              presetId: part.presetId,
            },
            congregationId,
            actorId,
          )
        await edit(inRooms)
        await edit(oneRoom)
        const read = async (id: number): Promise<Saved> => {
          const item = await tx.item.findFirstOrThrow({
            where: { id },
            include: { rooms: { include: { room: true } } },
          })
          return {
            track: item.track,
            trackOrder: item.trackOrder,
            durationMin: item.durationMin,
            rooms: item.rooms.map(row => row.room.name ?? '').sort(),
          }
        }
        out = { inRooms: await read(inRooms.id), oneRoom: await read(oneRoom.id), held }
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

describe('editing a meeting part held in several rooms', () => {
  it('keeps its « Salle » and order, its rooms with them, and writes the rest', async () => {
    const { inRooms } = await save()
    expect(inRooms).toEqual({
      track: 'Salle principale',
      trackOrder: 1,
      durationMin: 7,
      rooms: ['Salle B', 'Salle principale'],
    })
  })

  // What the edit page shows « Où » with, held in several rooms: the part held by rows, never an older meeting's copies.
  it('finds the part held in several rooms itself, not the copies of an older meeting', async () => {
    const { held, inRooms } = await save()
    expect(held).toHaveLength(1)
    expect(held[0]?.endsWith('@rows')).toBe(true)
    expect(inRooms.rooms).toHaveLength(2)
  })

  it('still moves a part in one room with its « Salle »', async () => {
    const { oneRoom } = await save()
    expect(oneRoom).toMatchObject({ track: 'Ailleurs', trackOrder: 5, durationMin: 7, rooms: ['Ailleurs'] })
  })
})
