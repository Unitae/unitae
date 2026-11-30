import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// merge_part_copies (parallel rooms R4): a meeting created before R4 holds a part in several rooms as one copy per room;
// merged, it is one part with a row per room, each room's people kept. On the rooms fixture (Paul holds the main room's
// copy, Marc « Salle B »'s), with what must stay as it is beside it: a part for everyone of the same name, a part in
// « Salle B » alone, the meeting already in rows. Runs as the app (RLS on). The file's function is defined first, as the
// schema's owner who alone may replace it, so the test reads the shipped SQL, not whatever was last deployed (#705
// review); CI applies the same file before the tests.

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

const SQL = readFileSync(join(import.meta.dirname, '20261205090000_merge_part_copies', 'migration.sql'), 'utf8')
// Everything but the final run: the function's definition.
const DEFINITION = SQL.slice(0, SQL.lastIndexOf('SELECT "merge_part_copies"();'))

class Rollback extends Error {}

beforeAll(async () => {
  await owner.$executeRawUnsafe(DEFINITION)
})

afterAll(async () => {
  await runtime.$disconnect()
  await owner.$disconnect()
})

type PartRead = { name: string; track: string; rooms: [string, string | null][] }

interface Read {
  merged: number
  again: number
  /** The copies meeting's programme, by part: its rooms (the main one as `main`) with who holds each. */
  copies: PartRead[]
  rowsBefore: string
  rowsAfter: string
  /** A copy made through an old row (EventPart): its row and its item gone. */
  legacyGone: { eventPart: number; item: number }
  notice: { entityId: number; debounceKey: string } | null
  partId: number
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
        const stamp = `merge-copies-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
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
        const paul = await person('Paul')
        const marc = await person('Marc')
        const luc = await person('Luc')
        const seeded = await seedMeetingsInRooms(
          tx,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [paul, marc] },
          { congregationId, actorId },
        )
        const names = new Map([
          [paul, 'Paul'],
          [marc, 'Marc'],
          [luc, 'Luc'],
        ])
        const part = await tx.item.findFirstOrThrow({
          where: { eventId: seeded.copies, name: seeded.partName, rooms: { some: { room: { key: 'main' } } } },
        })
        const copy = await tx.item.findFirstOrThrow({ where: { eventId: seeded.copies, track: 'Salle B' } })
        const scheduleId = part.scheduleId as number
        const base = { eventId: seeded.copies, scheduleId, congregationId }
        // Beside them: a part for everyone of the same name and place (no place in a room), and a part in « Salle B »
        // alone, with no copy in the main room.
        await tx.item.create({ data: { ...base, name: part.name, section: part.section, order: part.order } })
        await tx.item.create({
          data: {
            ...base,
            name: 'Réunion des anciens',
            section: part.section,
            order: 90,
            track: 'Salle B',
            trackOrder: 2,
          },
        })
        // Copies from before R2: a template part per room, each with its own order and template item (#705 review).
        await tx.item.create({
          data: {
            ...base,
            name: 'Discours spécial',
            section: 'Vie chrétienne',
            order: 50,
            track: 'Salle principale',
            trackOrder: 1,
          },
        })
        await tx.item.create({
          data: {
            ...base,
            name: 'Discours spécial',
            section: 'Vie chrétienne',
            order: 55,
            track: 'Salle B',
            trackOrder: 2,
            assigneeId: marc,
          },
        })
        // Two items of one name in « Salle B » beside one main-room copy (#705 review): the one at its order is its
        // copy; the other, a part of its own there, stays, as the run must not fail on the room the part then holds.
        const twice = { ...base, name: 'Discours X', section: 'Vie chrétienne' }
        // Luc's first and lowest, so the rule is the order, never the first or lowest one.
        await tx.item.create({ data: { ...twice, order: 2, track: 'Salle B', trackOrder: 2, assigneeId: luc } })
        await tx.item.create({ data: { ...twice, order: 4, track: 'Salle principale', trackOrder: 1 } })
        await tx.item.create({ data: { ...twice, order: 4, track: 'Salle B', trackOrder: 2, assigneeId: marc } })
        // Two in « Salle B », none at the part's order: both stay, with the part as it is.
        const neither = { ...base, name: 'Discours Y', section: 'Vie chrétienne' }
        await tx.item.create({ data: { ...neither, order: 5, track: 'Salle principale', trackOrder: 1 } })
        await tx.item.create({ data: { ...neither, order: 6, track: 'Salle B', trackOrder: 2, assigneeId: marc } })
        await tx.item.create({ data: { ...neither, order: 8, track: 'Salle B', trackOrder: 2, assigneeId: luc } })
        // Two main-room copies of one name (#705 review): the « Salle B » copy at @40 merges; the one at @49, beside
        // two candidates, stays, on the second run too (the merged part still counts).
        const zz = { ...base, name: 'ZZ', section: 'Vie chrétienne' }
        await tx.item.create({ data: { ...zz, order: 40, track: 'Salle principale', trackOrder: 1 } })
        await tx.item.create({ data: { ...zz, order: 41, track: 'Salle principale', trackOrder: 1 } })
        await tx.item.create({ data: { ...zz, order: 40, track: 'Salle B', trackOrder: 2, assigneeId: marc } })
        await tx.item.create({ data: { ...zz, order: 49, track: 'Salle B', trackOrder: 2, assigneeId: luc } })
        // A notice waiting for the « Salle B » copy.
        await tx.notificationEvent.create({
          data: {
            type: 'programme.assignment.assigned',
            entityType: 'Item',
            entityId: copy.id,
            recipientId: actorId,
            debounceKey: `Item:${copy.id}:user:${actorId}`,
            congregationId,
          },
        })
        // A copy of another part made through an old row, as an archive restored: its mirror makes the item and its
        // row in « Salle B », beside a main room's copy of the same part.
        const other = await tx.item.findFirstOrThrow({
          where: { eventId: seeded.copies, scheduleId, trackOrder: null, id: { not: part.id } },
          orderBy: { order: 'desc' },
        })
        await tx.item.update({ where: { id: other.id }, data: { track: 'Salle principale', trackOrder: 1 } })
        const legacy = await tx.eventPart.create({
          data: {
            ...base,
            name: other.name,
            section: other.section,
            order: other.order,
            track: 'Salle B',
            trackOrder: 2,
          },
        })
        const legacyItem = await tx.item.findFirstOrThrow({ where: { legacyPartId: legacy.id } })
        // Copies from before a room had a place (trackOrder): a room name alone (#705 review).
        const unplaced = { ...base, name: 'Témoignage', section: 'Vie chrétienne', order: 70 }
        await tx.item.create({ data: { ...unplaced, track: 'Salle principale' } })
        await tx.item.create({ data: { ...unplaced, track: 'Salle B', assigneeId: luc } })

        const snapshot = async (eventId: number) =>
          JSON.stringify(
            await tx.item.findMany({
              where: { eventId },
              select: { id: true, rooms: { select: { roomId: true, assigneeId: true } } },
              orderBy: { id: 'asc' },
            }),
          )
        const rowsBefore = await snapshot(seeded.rows)
        const call = async () =>
          Number(
            (await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT "merge_part_copies"(${congregationId}) AS n`))[0]?.n,
          )
        // The migration's own call first (every congregation it may see: the app's, here), then a restore's, scoped.
        const merged = Number((await tx.$queryRawUnsafe<{ n: number }[]>('SELECT "merge_part_copies"() AS n'))[0]?.n)
        const again = await call()

        const parts = await tx.item.findMany({
          where: {
            eventId: seeded.copies,
            scheduleId,
            name: {
              in: [
                part.name,
                'Réunion des anciens',
                'Discours spécial',
                'Discours X',
                'Discours Y',
                'ZZ',
                'Témoignage',
              ],
            },
          },
          include: { rooms: { include: { room: true }, orderBy: { room: { order: 'asc' } } } },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        })
        const notice = await tx.notificationEvent.findFirst({
          where: { congregationId, type: 'programme.assignment.assigned' },
          select: { entityId: true, debounceKey: true },
        })
        out = {
          merged,
          again,
          copies: parts.map(each => ({
            name: each.name,
            track: each.track,
            rooms: each.rooms.map(row => [
              row.room.key === 'main' ? 'main' : (row.room.name ?? '?'),
              row.assigneeId == null ? null : (names.get(row.assigneeId) ?? '?'),
            ]),
          })),
          rowsBefore,
          rowsAfter: await snapshot(seeded.rows),
          legacyGone: {
            eventPart: await tx.eventPart.count({ where: { id: legacy.id } }),
            item: await tx.item.count({ where: { id: legacyItem.id } }),
          },
          notice,
          partId: part.id,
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

describe('merge_part_copies', () => {
  it('makes a part’s copies one part held in their rooms, each room’s speaker kept', async () => {
    const { copies } = await read()
    const b = (who: string | null): [string, string | null] => ['Salle B', who]
    const main: [string, string | null] = ['main', null]
    expect(copies).toEqual([
      { name: expect.any(String), track: 'Salle principale', rooms: [['main', 'Paul'], b('Marc')] },
      { name: expect.any(String), track: '', rooms: [main] },
      { name: 'Discours X', track: 'Salle B', rooms: [b('Luc')] },
      { name: 'Discours X', track: 'Salle principale', rooms: [main, b('Marc')] },
      { name: 'Discours Y', track: 'Salle principale', rooms: [main] },
      { name: 'Discours Y', track: 'Salle B', rooms: [b('Marc')] },
      { name: 'Discours Y', track: 'Salle B', rooms: [b('Luc')] },
      { name: 'ZZ', track: 'Salle principale', rooms: [main, b('Marc')] },
      { name: 'ZZ', track: 'Salle principale', rooms: [main] },
      { name: 'ZZ', track: 'Salle B', rooms: [b('Luc')] },
      { name: 'Discours spécial', track: 'Salle principale', rooms: [main, b('Marc')] },
      { name: 'Témoignage', track: 'Salle principale', rooms: [main, b('Luc')] },
      { name: 'Réunion des anciens', track: 'Salle B', rooms: [b(null)] },
    ])
  })

  it('takes a copy made through an old row away with that row', async () => {
    const { legacyGone } = await read()
    expect(legacyGone).toEqual({ eventPart: 0, item: 0 })
  })

  it('has a notice waiting for a copy name its part', async () => {
    const { notice, partId } = await read()
    expect(notice?.entityId).toBe(partId)
    expect(notice?.debounceKey.startsWith(`Item:${partId}:user:`)).toBe(true)
  })

  it('leaves a meeting already in rows as it is, and finds nothing the second time', async () => {
    const { merged, again, rowsBefore, rowsAfter } = await read()
    expect(merged).toBe(6)
    expect(again).toBe(0)
    expect(rowsAfter).toBe(rowsBefore)
  })

  it('is run by the migration, for every congregation', () => {
    expect(SQL.trim().endsWith('SELECT "merge_part_copies"();')).toBe(true)
  })
})
