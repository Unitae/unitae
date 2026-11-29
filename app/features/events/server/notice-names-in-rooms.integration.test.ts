import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// How an assignment notice names a part (decided 2026-11-28): its name, and the room assigned or freed when the part
// is held in several (none given: its main room), which the e-mail names in its reader's language. Rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')
const { noticeOf } = await import('./event-part-rooms.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function names() {
  let out: Record<string, unknown> | undefined
  try {
    await testDb.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `notice-names-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await seedDefaultTemplates(tx, congregationId, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        await syncTemplateScheduleTemplates(tx, kind.id, congregationId)
        const seeded = await seedMeetingsInRooms(
          tx,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [null, null] },
          { congregationId, actorId },
        )
        const parts = await tx.item.findMany({
          where: { eventId: seeded.rows, schedule: { kind: 'programme' } },
          include: { rooms: { include: { room: true } } },
          orderBy: { order: 'asc' },
        })
        const inRooms = parts.find(part => part.rooms.length > 1)
        const oneRoom = parts.find(part => part.rooms.length === 1)
        const b = inRooms?.rooms.find(row => row.room.name === 'Salle B')
        if (inRooms == null || oneRoom == null || b == null) throw new Error('fixture shapes missing')
        out = {
          partName: inRooms.name,
          inB: await noticeOf(tx, inRooms.id, b.roomId, congregationId),
          inMain: await noticeOf(tx, inRooms.id, null, congregationId),
          oneRoom: await noticeOf(tx, oneRoom.id, b.roomId, congregationId),
          oneRoomName: oneRoom.name,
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

describe('noticeOf', () => {
  it('names the room of a part held in several, its main room when none is given, and no room for a part in one', async () => {
    const read = await names()
    expect(read.inB).toEqual({ name: read.partName, room: { name: 'Salle B', isMain: false } })
    expect(read.inMain).toEqual({ name: read.partName, room: { name: 'Salle principale', isMain: true } })
    expect(read.oneRoom).toEqual({ name: read.oneRoomName })
  })
})
