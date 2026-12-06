import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { applyStandIns } from './stand-ins'

// merge_part_copies (parallel rooms R4): a meeting created before R4 holds a part in several rooms as one copy per room;
// merged, it is one part with a row per room, each room's people kept. The meeting is written as the rows and copies
// themselves (the item triggers place each one in its room); what must stay as it is beside it: a part for everyone of
// the same name, a part in « Salle B » alone, the meeting already in rows. Runs as the app (RLS on). The file's function
// is defined first, as the schema's owner who alone may replace it, so the test reads the shipped SQL, not whatever was
// last deployed (#705 review); CI applies the same file before the tests. The old-row branch (a copy made through an
// EventPart) is retired with the mirror triggers (D8).

// The app's role, as DB_RUNTIME_URL names it. The stand-ins are DDL (CREATE on the schema is needed even for IF NOT
// EXISTS), so the fixture starts on the owner's connection and switches role inside its transaction, after them.
const appRole = new URL(process.env.DB_RUNTIME_URL ?? process.env.DB_URL ?? '').username
const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 1, connectionTimeoutMillis: 5000 }),
})

// Five copies merge here. The sixth of the file as it was (a copy made through an EventPart row) is retired with the
// mirror triggers, so its count goes with it.
const MERGED_COUNT = 5

const SQL = readFileSync(join(import.meta.dirname, '20261205090000_merge_part_copies', 'migration.sql'), 'utf8')
// Everything but the final run: the function's definition.
const DEFINITION = SQL.slice(0, SQL.lastIndexOf('SELECT "merge_part_copies"();'))

class Rollback extends Error {}

beforeAll(async () => {
  await owner.$executeRawUnsafe(DEFINITION)
})

afterAll(async () => {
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
    await owner.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `merge-copies-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        // The old rows and the legacy keys are dropped by PR 9e-2: the merge's last step reads them, so stand-ins.
        await applyStandIns(tx, 'eventPart', 'legacyKeys')
        await tx.$executeRawUnsafe(`SET LOCAL ROLE "${appRole}"`)
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        const kindId = (
          await tx.eventTemplate.create({ data: { name: 'Réunion', key: `${stamp}-kind`, congregationId } })
        ).id
        const person = async (firstname: string) =>
          (await tx.member.create({ data: { firstname, lastname: 'TEST', congregationId } })).id
        const paul = await person('Paul')
        const marc = await person('Marc')
        const luc = await person('Luc')
        const meeting = async (day: string) => {
          const event = await tx.event.create({
            data: {
              name: 'Réunion',
              startDate: new Date(`${day}T17:00:00Z`),
              endDate: new Date(`${day}T19:00:00Z`),
              templateId: kindId,
              congregationId,
            },
          })
          const schedule = await tx.schedule.create({
            data: { eventId: event.id, name: 'Réunion de semaine', kind: 'programme', congregationId },
          })
          return { eventId: event.id, scheduleId: schedule.id }
        }
        // The meeting whose one part is held in « Salle principale » and « Salle B », each copy written by its track.
        const rows = await meeting('2099-03-11')
        const rowsMain = await tx.item.create({
          data: {
            name: 'Discours',
            section: 'Joyaux',
            order: 1,
            track: 'Salle principale',
            trackOrder: 1,
            eventId: rows.eventId,
            scheduleId: rows.scheduleId,
            assigneeId: paul,
            congregationId,
          },
        })
        await tx.itemRoom.create({
          data: {
            itemId: rowsMain.id,
            roomId: (
              await tx.scheduleRoom.create({
                data: { scheduleId: rows.scheduleId, name: 'Salle B', order: 1, congregationId },
              })
            ).id,
            assigneeId: marc,
            congregationId,
          },
        })
        // The meeting holding copies, one item per room, as meetings created before R4 do.
        const copies = await meeting('2099-03-04')
        const partName = 'Discours'
        const base = { eventId: copies.eventId, scheduleId: copies.scheduleId, congregationId }
        const part = await tx.item.create({
          data: {
            ...base,
            name: partName,
            section: 'Joyaux',
            order: 1,
            track: 'Salle principale',
            trackOrder: 1,
            assigneeId: paul,
          },
        })
        const copy = await tx.item.create({
          data: {
            ...base,
            name: partName,
            section: 'Joyaux',
            order: 1,
            track: 'Salle B',
            trackOrder: 2,
            assigneeId: marc,
          },
        })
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
        // Copies from before R2: a template part per room, each with its own order (#705 review).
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
        // copy; the other, a part of its own there, stays.
        const twice = { ...base, name: 'Discours X', section: 'Vie chrétienne' }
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
        // Copies from before a room had a place (trackOrder): a room name alone (#705 review).
        const unplaced = { ...base, name: 'Témoignage', section: 'Vie chrétienne', order: 70 }
        await tx.item.create({ data: { ...unplaced, track: 'Salle principale' } })
        await tx.item.create({ data: { ...unplaced, track: 'Salle B', assigneeId: luc } })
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

        const snapshot = async (eventId: number) =>
          JSON.stringify(
            await tx.item.findMany({
              where: { eventId },
              select: { id: true, rooms: { select: { roomId: true, assigneeId: true } } },
              orderBy: { id: 'asc' },
            }),
          )
        const rowsBefore = await snapshot(rows.eventId)
        const call = async () =>
          Number(
            (await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT "merge_part_copies"(${congregationId}) AS n`))[0]?.n,
          )
        // The migration's own call first (every congregation it may see: the app's, here), then a restore's, scoped.
        const merged = Number((await tx.$queryRawUnsafe<{ n: number }[]>('SELECT "merge_part_copies"() AS n'))[0]?.n)
        const again = await call()

        const parts = await tx.item.findMany({
          where: {
            eventId: copies.eventId,
            scheduleId: copies.scheduleId,
            name: {
              in: [partName, 'Réunion des anciens', 'Discours spécial', 'Discours X', 'Discours Y', 'ZZ', 'Témoignage'],
            },
          },
          include: { rooms: { include: { room: true }, orderBy: { room: { order: 'asc' } } } },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        })
        const notice = await tx.notificationEvent.findFirst({
          where: { congregationId, type: 'programme.assignment.assigned' },
          select: { entityId: true, debounceKey: true },
        })
        const names = new Map([
          [paul, 'Paul'],
          [marc, 'Marc'],
          [luc, 'Luc'],
        ])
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
          rowsAfter: await snapshot(rows.eventId),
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

  it('has a notice waiting for a copy name its part', async () => {
    const { notice, partId } = await read()
    expect(notice?.entityId).toBe(partId)
    expect(notice?.debounceKey.startsWith(`Item:${partId}:user:`)).toBe(true)
  })

  it('leaves a meeting already in rows as it is, and finds nothing the second time', async () => {
    const { merged, again, rowsBefore, rowsAfter } = await read()
    expect(merged).toBe(MERGED_COUNT)
    expect(again).toBe(0)
    expect(rowsAfter).toBe(rowsBefore)
  })

  it('is run by the migration, for every congregation', () => {
    expect(SQL.trim().endsWith('SELECT "merge_part_copies"();')).toBe(true)
  })
})
