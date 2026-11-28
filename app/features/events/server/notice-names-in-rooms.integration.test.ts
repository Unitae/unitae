import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// How an assignment notice names a part (decided 2026-11-28): in the room assigned or freed when the part is held in
// several (« Lecture — Salle B »; none named: its main room), else its name alone. On the rooms fixture, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')
const { noticeNameOf } = await import('./event-part-rooms.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function names() {
  let out: { partName: string; inB?: string; inMain?: string; oneRoom?: string; oneRoomName: string } | undefined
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
          inB: await noticeNameOf(tx, inRooms.id, b.roomId, congregationId),
          inMain: await noticeNameOf(tx, inRooms.id, null, congregationId),
          oneRoom: await noticeNameOf(tx, oneRoom.id, b.roomId, congregationId),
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

describe('noticeNameOf', () => {
  it('names the room of a part held in several, its main room when none is named, and a part in one room alone', async () => {
    const read = await names()
    expect(read.inB).toBe(`${read.partName} — Salle B`)
    expect(read.inMain).toBe(`${read.partName} — Salle principale`)
    expect(read.oneRoom).toBe(read.oneRoomName)
  })
})
