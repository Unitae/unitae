import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'
import { EntityIdMap } from './data-transfer.type'

// A meeting's rooms through the archive (2.24, ): the fixture's meeting with one item and a row per
// room (Paul in the main room, Marc in « Salle B ») is exported, then restored in another congregation. The archive
// writes the part's « Salle B » as a copy too, for older versions; a 2.24 restore takes the rooms instead. Rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('~/features/events/index.server')
const { buildExportSteps } = await import('./export-congregation.server')
const mod = await import('./import-congregation.server')
const { importMeetings } = await import('./import-meetings.server')
const { importMeetingRooms } = await import('./import-meeting-rooms.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Read {
  /** The part's lines in the old file: its main room's and its « Salle B » copy (a negative id). */
  copies: { id: number; track: string; trackOrder: number | null; assignee: string | null }[]
  rows: number
  /** The restored part: its items, and its rooms with their speaker. */
  restored: {
    items: number
    labels: (string | null)[]
    rooms: { room: string | null; key: string | null; speaker: string | null }[]
  }
  /** On the restored meeting of copies: the parts holding two rooms or more, and the « Salle B » copy's room. */
  copiesMeeting: { held: number; secondCopyRoom: string | null; speakerInB: string | null }
  /** Restored parts still holding people on their item, not their rows (none). */
  itemsWithPeople: number
  /** On both restored meetings: the parts in « Salle B » that are not its copy, or its copies elsewhere. */
  misplaced: string[]
  /** Whether the export writes every copy in another room after the main rooms' parts, as an older restore needs. */
  mainCopiesFirst: boolean
}

/** The export's parts with a track place, in file order: none in another room before one in its main room. */
function otherRoomsLast(lines: unknown[]) {
  const others = lines.map(line => ((line as { trackOrder: number | null }).trackOrder ?? 1) > 1)
  return others.every((other, index) => other || !others.slice(0, index).includes(true))
}

/**
 * A file as the test's archive holds it: the parts backwards, so a « Salle B » copy comes before its main room's as on
 * some real archives (#700's review); for a `legacy` (2.23) archive, without the rooms files nor 2.24's copies. Null
 * when the file is left out.
 */
function archiveLines(name: string, exported: unknown[], legacy: boolean) {
  if (legacy && (name === 'schedule-rooms' || name === 'programme-part-rooms')) return null
  const kept = legacy ? exported.filter(line => ((line as { id?: number }).id ?? 1) > 0) : exported
  return name === 'programme-part-assignments' ? [...kept].reverse() : kept
}

/** `legacy`: the archive as a 2.23 app wrote it, without the rooms files nor the copies only 2.24 adds. */
async function roundTrip({ legacy = false } = {}): Promise<Read> {
  let out: Read | undefined
  try {
    await testDb.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const scope = (id: number) => tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(id)}'`)
        const stamp = `imr-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const source = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await scope(source)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId: source } })
        ).id
        await seedDefaultTemplates(tx, source, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        const person = async (firstname: string) =>
          (await tx.member.create({ data: { firstname, lastname: 'TEST', congregationId: source } })).id
        const marc = await person('Marc')
        const seeded = await seedMeetingsInRooms(
          tx,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [await person('Paul'), marc] },
          { congregationId: source, actorId },
        )
        const part = await tx.item.findFirstOrThrow({
          where: { eventId: seeded.rows, rooms: { some: { assigneeId: marc } } },
          select: { id: true, name: true },
        })
        await tx.item.update({ where: { id: part.id }, data: { speakerLabel: 'Orateur', readerLabel: 'Lecteur' } })

        // The archive, as the export writes it.
        const zip = new JsZip()
        const data = zip.folder('data') as JsZip
        const files: Record<string, unknown[]> = {}
        let mainCopiesFirst = false
        for (const step of buildExportSteps(tx, source, { includeFiles: false, includeAuditLogs: false })) {
          const exported = await step.export()
          if (step.name === 'programme-part-assignments') mainCopiesFirst = otherRoomsLast(exported)
          const lines = archiveLines(step.name, exported, legacy)
          if (lines == null) continue
          files[step.name] = lines
          data.file(`${step.name}.ndjson`, lines.map(line => JSON.stringify(line)).join('\n'))
        }
        const names = new Map(
          (files.members as { id: number; firstname: string }[]).map(member => [member.id, member.firstname]),
        )
        const lines = (
          files['programme-part-assignments'] as Read['copies'][number][] & { assigneeId: number | null }[]
        ).filter(
          line =>
            (line as unknown as { name: string }).name === part.name &&
            (line as unknown as { eventId: number }).eventId === seeded.rows,
        )
        const copies = [...lines]
          .sort((a, b) => (a.trackOrder ?? 0) - (b.trackOrder ?? 0))
          .map(line => ({
            id: line.id,
            track: line.track,
            trackOrder: line.trackOrder,
            assignee: names.get((line as unknown as { assigneeId: number | null }).assigneeId ?? -1) ?? null,
          }))
        const rows = ((files['programme-part-rooms'] ?? []) as { itemId: number }[]).filter(
          row => row.itemId === part.id,
        ).length

        // The restore, in another congregation.
        const target = (
          await tx.congregation.create({ data: { name: `${stamp}-b`, slug: `${stamp}-b`, active: true } })
        ).id
        await scope(target)
        const loaded = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer' }))
        const idMap = new EntityIdMap()
        await mod.importSettings(loaded, tx, target)
        await mod.importRoles(loaded, tx, idMap, target)
        await mod.importMembers(loaded, tx, idMap, target)
        await mod.importSpeakerCongregations(loaded, tx, idMap, target)
        await mod.importExternalSpeakers(loaded, tx, idMap, target)
        await importMeetings(loaded, tx, idMap, target, async () => undefined)
        const restoredEvent = idMap.get('events', seeded.rows)
        const items = await tx.item.findMany({
          where: { eventId: restoredEvent, name: part.name, schedule: { kind: 'programme' } },
          select: {
            id: true,
            speakerLabel: true,
            readerLabel: true,
            rooms: {
              select: {
                room: { select: { name: true, key: true, order: true } },
                assignee: { select: { firstname: true } },
              },
            },
          },
        })
        const copiesEvent = idMap.get('events', seeded.copies)
        const copyItems = await tx.item.findMany({
          where: { eventId: copiesEvent, schedule: { kind: 'programme' } },
          select: { name: true, track: true, rooms: { select: { room: { select: { name: true, key: true } } } } },
        })
        const secondCopy = copyItems.find(item => item.name === part.name && item.track === 'Salle B')
        const placed = await tx.item.findMany({
          where: { eventId: { in: [copiesEvent, restoredEvent] }, schedule: { kind: 'programme' } },
          select: { id: true, name: true, track: true, rooms: { select: { room: { select: { name: true } } } } },
        })
        const misplaced = placed.flatMap(item =>
          item.rooms
            .filter(
              row =>
                (row.room.name === 'Salle B') !==
                (item.track === 'Salle B' || (item.rooms.length > 1 && row.room.name === 'Salle B')),
            )
            .map(() => `${item.name} (${item.track || 'main'})`),
        )
        const itemsWithPeople = await tx.item.count({
          where: {
            eventId: { in: [copiesEvent, restoredEvent] },
            schedule: { kind: 'programme' },
            OR: [{ assigneeId: { not: null } }, { assistantId: { not: null } }, { externalSpeakerId: { not: null } }],
          },
        })
        out = {
          itemsWithPeople,
          mainCopiesFirst,
          misplaced,
          copiesMeeting: {
            held: copyItems.filter(item => item.rooms.length > 1).length,
            secondCopyRoom: secondCopy?.rooms[0]?.room.name ?? null,
            // Whoever holds the part's « Salle B », copy or row: Marc in the source.
            speakerInB:
              (
                await tx.itemRoom.findFirst({
                  where: { item: { eventId: copiesEvent, name: part.name }, room: { name: 'Salle B' } },
                  select: { assignee: { select: { firstname: true } } },
                })
              )?.assignee?.firstname ?? null,
          },
          copies,
          rows,
          restored: {
            items: items.length,
            labels: items.flatMap(item => [item.speakerLabel, item.readerLabel]),
            rooms: (items[0]?.rooms ?? [])
              .sort((a, b) => a.room.order - b.room.order)
              .map(row => ({ room: row.room.name, key: row.room.key, speaker: row.assignee?.firstname ?? null })),
          },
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

describe('a meeting’s rooms through the archive', () => {
  it('writes a part held in two rooms as its rooms, and as a copy per room for older versions', async () => {
    const { copies, rows } = await roundTrip()
    expect(rows).toBe(2)
    expect(copies).toEqual([
      expect.objectContaining({ track: 'Salle principale', trackOrder: 1, assignee: 'Paul' }),
      expect.objectContaining({ track: 'Salle B', trackOrder: 2, assignee: 'Marc' }),
    ])
    expect(copies[0]?.id).toBeGreaterThan(0)
    expect(copies[1]?.id).toBeLessThan(0)
    expect((await roundTrip()).mainCopiesFirst).toBe(true)
  })

  // Its rows are the archive's, never beside the one the database made, and its copies made one part (merge_part_copies).
  it('restores a 2.24 archive’s copies as one part held in their rooms, whatever their order', async () => {
    const { copiesMeeting } = await roundTrip()
    // The source's copies, exported as copies (taken before the merge): merged on restore, « Salle B » kept.
    expect(copiesMeeting).toEqual({ held: 1, secondCopyRoom: null, speakerInB: 'Marc' })
  })

  // A 2.23 archive's copies, the « Salle B » one first in the file: each placed in the room it names, then made one part
  // held in their rooms (merge_part_copies, the migration's rule).
  it('restores an older archive’s copies as one part held in their rooms, whatever their order', async () => {
    const { misplaced, copiesMeeting } = await roundTrip({ legacy: true })
    expect(misplaced).toEqual([])
    expect(copiesMeeting).toEqual({ held: 1, secondCopyRoom: null, speakerInB: 'Marc' })
  })

  // A part's people end on its rows alone, whichever archive.
  it('leaves no restored part’s people on its item, from either archive', async () => {
    expect((await roundTrip()).itemsWithPeople).toBe(0)
    expect((await roundTrip({ legacy: true })).itemsWithPeople).toBe(0)
  })

  it('restores the part once, held in its two rooms with their speakers', async () => {
    const { restored } = await roundTrip()
    expect(restored.items).toBe(1)
    expect(restored.labels).toEqual(['Orateur', 'Lecteur'])
    expect(restored.rooms).toEqual([
      expect.objectContaining({ key: 'main', speaker: 'Paul' }),
      expect.objectContaining({ room: 'Salle B', speaker: 'Marc' }),
    ])
  })
})

// A row the restore cannot place (its part or its room not in the archive, or its part not restored) is counted and
// logged, never dropped without a word: a part's people live on its rows alone (#709 review).
describe('a room row the restore cannot place', () => {
  it('is counted as skipped, and nothing is written for it', async () => {
    let read: { result: unknown; rows: number } | undefined
    try {
      await testDb.$transaction(async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `imr-skip-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const row = { assigneeId: null, assistantId: null, externalSpeakerId: null, hasConflict: false }
        const zip = new JsZip()
        const data = zip.folder('data') as JsZip
        data.file('schedule-rooms.ndjson', '')
        data.file(
          'programme-part-rooms.ndjson',
          [
            { itemId: 1, roomId: 10, ...row }, // its part is not in the archive
            { itemId: 2, roomId: 99, ...row }, // its room is not
            { itemId: 3, roomId: 10, ...row }, // its part is, but no part was restored from it
          ]
            .map(line => JSON.stringify(line))
            .join('\n'),
        )
        const idMap = new EntityIdMap()
        idMap.set('programme-part-assignments', 2, 2_000_000_002)
        idMap.set('programme-part-assignments', 3, 2_000_000_003)
        idMap.set('schedule-rooms', 10, 2_000_000_010)
        const result = await importMeetingRooms(zip, tx, idMap, congregationId)
        read = { result, rows: await tx.itemRoom.count({ where: { congregationId } }) }
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    expect(read).toEqual({ result: { restored: 0, skipped: 3 }, rows: 0 })
  })
})
