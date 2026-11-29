import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// 20261207090000_room_fold_keeps_people: a room folded into the meeting's main room (a part written with its name as
// the main hall, order 1) takes its parts with it, all or none, and nobody loses an assignment; when it stays, the part
// written goes into it, where its name says. The file's functions are defined first, as the schema's owner, and the
// database's own put back afterwards; the cases run as the app (RLS on), on the rooms fixture (Paul holds the main room
// of its part, Marc « Salle B »), rolled back.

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

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')

const SQL = readFileSync(join(import.meta.dirname, '20261207090000_room_fold_keeps_people', 'migration.sql'), 'utf8')

class Rollback extends Error {}

// The database's own definitions of the functions the file redefines, put back afterwards.
const REDEFINED = ['"schedule_room_for"(int, text, int, int, boolean)', '"prune_schedule_rooms"(int)']
let before: string[] = []

beforeAll(async () => {
  before = await Promise.all(
    REDEFINED.map(async signature => {
      const [found] = await owner.$queryRawUnsafe<{ fn: string }[]>(
        `SELECT pg_get_functiondef('${signature}'::regprocedure) AS fn`,
      )
      if (found == null) throw new Error(`${signature} not found`)
      return found.fn
    }),
  )
  await owner.$executeRawUnsafe(SQL)
})

afterAll(async () => {
  for (const definition of before) await owner.$executeRawUnsafe(definition)
  await runtime.$disconnect()
  await owner.$disconnect()
})

interface Read {
  /** The meeting's rooms, in order. */
  rooms: (string | null)[]
  /** Who holds each room of the part held in two, by room name. */
  inRooms: Record<string, number | null>
  /** The part alone in « Salle B »: its room's name and who holds it. */
  lone: { room: string | null; assigneeId: number | null }
  /** The part written with « Salle B » as the main hall: its rows' rooms and who holds them. */
  moved: { room: string | null; assigneeId: number | null }[]
  people: { paul: number; marc: number; jean: number; luc: number }
}

/** A room by name, the main one as `main`. */
const nameOf = (room: { key: string | null; name: string | null }) => (room.key === 'main' ? 'main' : room.name)

/** The meeting's rooms after the fold, and where each part of the case ended, with who holds it. */
async function readAfter(
  tx: TransactionClient,
  ids: { scheduleId: number; inRooms: number; lone: number; moved: number },
): Promise<Omit<Read, 'people'>> {
  const rooms = await tx.scheduleRoom.findMany({ where: { scheduleId: ids.scheduleId }, orderBy: { order: 'asc' } })
  const rowsOf = (itemId: number) => tx.itemRoom.findMany({ where: { itemId }, include: { room: true } })
  const loneRow = (await rowsOf(ids.lone))[0]
  return {
    rooms: rooms.map(room => room.name),
    inRooms: Object.fromEntries((await rowsOf(ids.inRooms)).map(row => [nameOf(row.room), row.assigneeId])),
    lone: { room: loneRow == null ? null : nameOf(loneRow.room), assigneeId: loneRow?.assigneeId ?? null },
    moved: (await rowsOf(ids.moved)).map(row => ({ room: nameOf(row.room), assigneeId: row.assigneeId })),
  }
}

/** `collides`: the two-room part keeps its « Salle B » row (a part in both rooms); otherwise it leaves that room. */
async function fold({ collides }: { collides: boolean }): Promise<Read> {
  let out: Read | undefined
  try {
    await runtime.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `room-fold-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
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
        const people = {
          paul: await person('Paul'),
          marc: await person('Marc'),
          jean: await person('Jean'),
          luc: await person('Luc'),
        }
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
        const oneRoom = parts.find(part => part.rooms.length === 1 && part.track === '')
        if (inRooms == null || oneRoom == null) throw new Error('fixture shapes missing')
        const scheduleId = inRooms.scheduleId as number
        // A part in « Salle B » alone, Jean holding it.
        const lone = await tx.item.create({
          data: {
            name: 'Témoignage',
            section: 'Vie chrétienne',
            order: 80,
            track: 'Salle B',
            trackOrder: 2,
            eventId: seeded.rows,
            scheduleId,
            congregationId,
          },
        })
        await tx.itemRoom.updateMany({ where: { itemId: lone.id }, data: { assigneeId: people.jean } })
        if (!collides) {
          await tx.itemRoom.deleteMany({ where: { itemId: inRooms.id, room: { name: 'Salle B' } } })
        }
        // The fixture's own shape, so a change to it fails here, not as the function.
        const inB = await tx.itemRoom.count({ where: { room: { scheduleId, name: 'Salle B' } } })
        if (inB !== (collides ? 2 : 1)) throw new Error(`« Salle B » holds ${String(inB)} rows`)

        // Luc holds the part about to be written, in the main room.
        await tx.itemRoom.updateMany({ where: { itemId: oneRoom.id }, data: { assigneeId: people.luc } })
        // That part written with « Salle B » as its track and the main hall's order: the room folds into main.
        await tx.item.update({ where: { id: oneRoom.id }, data: { track: 'Salle B', trackOrder: 1 } })

        out = {
          ...(await readAfter(tx, { scheduleId, inRooms: inRooms.id, lone: lone.id, moved: oneRoom.id })),
          people,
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

describe('room_fold_keeps_people', () => {
  it('keeps the room when a part is held in it and in the main room, and nobody loses an assignment', async () => {
    const read = await fold({ collides: true })
    expect(read.inRooms).toEqual({ main: read.people.paul, 'Salle B': read.people.marc })
    expect(read.lone).toEqual({ room: 'Salle B', assigneeId: read.people.jean })
    expect(read.rooms).toEqual(['Salle principale', 'Salle B'])
    // Where its name says, so every reader (its row, its track) places it alike, Luc with it.
    expect(read.moved).toEqual([{ room: 'Salle B', assigneeId: read.people.luc }])
  })

  it('still folds a room no part shares with the main room: its parts join it, with who holds them', async () => {
    const read = await fold({ collides: false })
    expect(read.lone).toEqual({ room: 'main', assigneeId: read.people.jean })
    expect(read.inRooms).toEqual({ main: read.people.paul })
    expect(read.rooms).toEqual(['Salle B'])
    expect(read.moved).toEqual([{ room: 'main', assigneeId: read.people.luc }])
  })
})
