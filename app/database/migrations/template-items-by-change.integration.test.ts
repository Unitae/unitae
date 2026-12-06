import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// 20261220090000_template_items_by_change: the template mirrors follow an old row's change, the old tables' owner checks
// are gone, template items have a room twin, a directly written part is held in its rooms, and the item-level merge
// of copies. CI applies the migration before the suite, so the triggers and functions are the shipped ones: the
// scenarios write rows as the app (items) and as an old-image writer (old rows), inside one rolled-back transaction,
// and only the backfill statement of the shipped file is replayed.

// Runs against DB_URL rather than DB_RUNTIME_URL: a migration executes as the schema owner.
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

afterAll(async () => {
  await db.$disconnect()
})

const SQL = readFileSync(join(import.meta.dirname, '20261220090000_template_items_by_change', 'migration.sql'), 'utf8')
const BACKFILL_START = SQL.indexOf('\n-- Backfill:')
const BACKFILL_END = SQL.indexOf('\n-- 3. The mirrors follow changes. A template')
const BACKFILL = SQL.slice(BACKFILL_START, BACKFILL_END)
  .split('\n')
  .filter(line => !line.trimStart().startsWith('--'))
  .join('\n')
  .split(';')
  .map(statement => statement.trim())
  .filter(statement => statement.length > 0)

const TEMPLATE_INSERT = /INSERT INTO "TemplateItem" \(([^)]*)\)/
const TEMPLATE_UPDATE = /UPDATE "TemplateItem" AS ti SET([\s\S]*?)WHERE/
const CASE_COLUMN = /"(\w+)" = CASE/g

class Rollback extends Error {}

interface Result {
  /** Old-row update reaches an item still in step, and a column the app changed stays. */
  followed: { name: string; durationMin: number | null }
  kept: { name: string; order: number }
  /** Insert still creates its item. */
  inserted: { legacyPartId: number | null; name: string; scheduleTemplateId: number | null } | null
  /** An item the app deleted is not brought back by its old row's SET NULL. */
  resurrected: number
  oldPresetAfterDelete: number | null
  /** The duty schedule template goes once its item is deleted, its old row remaining. */
  deletedTemplate: boolean
  oldServiceRemains: number
  /** An item of a schedule template no kind uses cannot lose it, and that template cannot go from under it. */
  owner: { leaveRefused: boolean; deleteRefused: boolean }
  /** The room backfill: rows of TemplatePartRoom, and of TemplateItemRoom through the legacy key. */
  partRooms: string[]
  itemRooms: string[]
  backfill: { emptied: number; firstReplay: number; secondReplay: number }
  /** The new table's tenant isolation, as every tenant table has it. */
  rls: { forced: boolean; policies: number }
  /** The duty side: an old row's change reaches an in-step item, an app change is kept. */
  service: { followed: string; kept: string }
  /** The room mirror: an old room row's insert and delete reach the item. */
  roomAdded: string[]
  roomRemoved: string[]
  /** A directly written part: its rooms, then after moves. */
  direct: {
    plain: string[]
    withTrack: string[]
    moved: string[]
    movedOut: string[]
    movedRoomOf: number[]
    other: number
  }
  /** Allowed roles: the app took a role off an item, the old row then changes slot: nothing is put back. */
  roleNotPutBack: string[]
  /** A mirrored part written on its item directly, then by its old row: its rooms follow each move, once. */
  mirroredMoves: {
    moved: string[]
    movedTemplate: number[]
    movedOut: string[]
    retracked: string[]
    oldRowMove: string[]
    oldRowMoveRows: number
    oldRowPartRows: number
    oldRowTemplate: number[]
    programme: number
    other: number
  }
  /** A room the track names merged into the main room by a part placed first in it: nobody loses a room. */
  mergedRooms: { later: string[]; first: string[] }
  /** The item-level merge. */
  merged: { first: number; second: number; copyGone: boolean; itemRepointed: boolean; kept: string[] }
}

let memo: Promise<Result> | undefined

/** Room rows of an item as `key` for the main room, else the room's name. */
async function roomsOfItem(tx: PrismaClient, itemId: number): Promise<string[]> {
  const rows = await tx.templateItemRoom.findMany({ where: { templateItemId: itemId }, include: { room: true } })
  return rows.map(row => (row.room.key === 'main' ? 'main' : (row.room.name ?? '?'))).sort()
}

/** Fixture rows of one congregation, written and rolled back. */
function scenarios(): Promise<Result> {
  memo ??= (async () => {
    let result: Result | undefined
    try {
      await db.$transaction(async t => {
        const tx = t as unknown as PrismaClient
        const stamp = `tibc-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        const programme = (
          await tx.scheduleTemplate.create({ data: { name: `${stamp}-p`, kind: 'programme', congregationId } })
        ).id
        const other = (
          await tx.scheduleTemplate.create({ data: { name: `${stamp}-q`, kind: 'programme', congregationId } })
        ).id
        const duty = (await tx.scheduleTemplate.create({ data: { name: `${stamp}-d`, kind: 'duty', congregationId } }))
          .id
        const role = (await tx.role.create({ data: { key: `r-${stamp}`, name: 'r', congregationId } })).id
        // The kind the parts below belong to: one of its items may leave its schedule template, keeping the kind.
        const kind = (await tx.eventTemplate.create({ data: { name: stamp, key: stamp, congregationId } })).id
        const event = await tx.event.create({
          data: { name: stamp, startDate: new Date(), endDate: new Date(), congregationId },
        })

        // A part written as the old code writes it: the mirror makes its item, the room trigger its room.
        const oldPart = await tx.templatePart.create({
          data: {
            name: 'Lecture',
            section: 'Joyaux',
            order: 1,
            templateId: kind,
            scheduleTemplateId: programme,
            congregationId,
          },
        })
        const itemOf = (legacyPartId: number) => tx.templateItem.findFirstOrThrow({ where: { legacyPartId } })
        const item = await itemOf(oldPart.id)

        // A. The old row's change reaches an item in step with it.
        await tx.templatePart.update({ where: { id: oldPart.id }, data: { name: 'Lecture 2', durationMin: 5 } })
        const afterFollow = await tx.templateItem.findUniqueOrThrow({ where: { id: item.id } })
        const followed = { name: afterFollow.name, durationMin: afterFollow.durationMin }

        // B. An item the app changed keeps its value; the column it did not change follows the old row.
        await tx.templateItem.update({ where: { id: item.id }, data: { name: 'Written by the app' } })
        await tx.templatePart.update({ where: { id: oldPart.id }, data: { name: 'Old again', order: 7 } })
        const afterKeep = await tx.templateItem.findUniqueOrThrow({ where: { id: item.id } })
        const kept = { name: afterKeep.name, order: afterKeep.order }

        // C. An insert still creates its item.
        const newPart = await tx.templatePart.create({
          data: { name: 'Discours', order: 2, scheduleTemplateId: programme, congregationId },
        })
        const made = await tx.templateItem.findFirst({ where: { legacyPartId: newPart.id } })
        const inserted = made && {
          legacyPartId: made.legacyPartId,
          name: made.name,
          scheduleTemplateId: made.scheduleTemplateId,
        }

        // D. An item the app deleted is not brought back by its old row's preset going (SET NULL on the old row).
        const preset = await tx.partPreset.create({ data: { key: `p-${stamp}`, name: 'P', congregationId } })
        const presetPart = await tx.templatePart.create({
          data: { name: 'Preset', order: 3, scheduleTemplateId: programme, presetId: preset.id, congregationId },
        })
        await tx.templateItem.delete({ where: { id: (await itemOf(presetPart.id)).id } })
        await tx.partPreset.delete({ where: { id: preset.id } })
        const resurrected = await tx.templateItem.count({ where: { legacyPartId: presetPart.id } })
        const oldPresetAfterDelete = (await tx.templatePart.findUniqueOrThrow({ where: { id: presetPart.id } }))
          .presetId

        // F2. The duty side follows its old row in step, and keeps what the app wrote.
        const dutyPart = await tx.templateServicePart.create({
          data: { name: 'Accueil', key: `accueil-${stamp}`, order: 1, scheduleTemplateId: duty, congregationId },
        })
        const dutyItem = await tx.templateItem.findFirstOrThrow({ where: { legacyServiceId: dutyPart.id } })
        await tx.templateServicePart.update({ where: { id: dutyPart.id }, data: { name: 'Accueil 2' } })
        const followedName = (await tx.templateItem.findUniqueOrThrow({ where: { id: dutyItem.id } })).name
        await tx.templateItem.update({ where: { id: dutyItem.id }, data: { name: 'Written by the app' } })
        await tx.templateServicePart.update({ where: { id: dutyPart.id }, data: { name: 'Old again' } })
        const keptName = (await tx.templateItem.findUniqueOrThrow({ where: { id: dutyItem.id } })).name
        const serviceState = { followed: followedName, kept: keptName }

        // E. A schedule template no kind uses goes once its items were deleted, their old rows remaining.
        const service = await tx.templateServicePart.create({
          data: { name: 'Accueil', key: `accueil-${stamp}`, order: 1, scheduleTemplateId: duty, congregationId },
        })
        // Deleted as the app deletes it (deleteScheduleTemplate): every item of the template first, F2's too.
        await tx.templateItem.deleteMany({ where: { scheduleTemplateId: duty } })
        await tx.scheduleTemplate.delete({ where: { id: duty } })
        const deletedTemplate = (await tx.scheduleTemplate.findUnique({ where: { id: duty } })) === null
        const oldServiceRemains = await tx.templateServicePart.count({ where: { id: service.id } })

        // F. The room backfill equals TemplatePartRoom for every mirrored part, and replaying it changes nothing.
        const roomRows = (sql: string) => tx.$queryRawUnsafe<{ k: string }[]>(sql, congregationId)
        const partRooms = (
          await roomRows(
            `SELECT l."templatePartId" || ':' || l."roomId" AS k FROM "TemplatePartRoom" l
             JOIN "TemplateItem" ti ON ti."legacyPartId" = l."templatePartId" WHERE l."congregationId" = $1`,
          )
        )
          .map(row => row.k)
          .sort()
        const itemRoomKeys = `SELECT ti."legacyPartId" || ':' || r."roomId" AS k FROM "TemplateItemRoom" r
          JOIN "TemplateItem" ti ON ti."id" = r."templateItemId" WHERE r."congregationId" = $1`
        await tx.$executeRawUnsafe(
          `DELETE FROM "TemplateItemRoom" WHERE "templateItemId" IN (
             SELECT "id" FROM "TemplateItem" WHERE "congregationId" = $1 AND "legacyPartId" IS NOT NULL)`,
          congregationId,
        )
        const emptied = (await roomRows(itemRoomKeys)).length
        for (const statement of BACKFILL) await tx.$executeRawUnsafe(statement)
        const firstReplay = (await roomRows(itemRoomKeys)).length
        const itemRooms = (await roomRows(itemRoomKeys)).map(row => row.k).sort()
        for (const statement of BACKFILL) await tx.$executeRawUnsafe(statement)
        const secondReplay = (await roomRows(itemRoomKeys)).length
        const backfill = { emptied, firstReplay, secondReplay }
        const [rls] = await tx.$queryRaw<{ forced: boolean; policies: bigint }[]>`
          SELECT c.relforcerowsecurity AS forced,
            (SELECT COUNT(*) FROM pg_policies p WHERE p.tablename = c.relname AND p.policyname = 'tenant_isolation') AS policies
          FROM pg_class c WHERE c.relname = 'TemplateItemRoom' AND c.relkind = 'r'`
        const rlsState = { forced: rls.forced, policies: Number(rls.policies) }

        // G. An old room row's insert and delete reach the item.
        const annexe = await tx.scheduleTemplateRoom.create({
          data: { name: 'Annexe', order: 1, scheduleTemplateId: programme, congregationId },
        })
        await tx.templatePartRoom.create({ data: { templatePartId: oldPart.id, roomId: annexe.id, congregationId } })
        const roomAdded = await roomsOfItem(tx, item.id)
        await tx.templatePartRoom.delete({
          where: { templatePartId_roomId: { templatePartId: oldPart.id, roomId: annexe.id } },
        })
        const roomRemoved = await roomsOfItem(tx, item.id)

        // M. A mirrored part written on its item directly: moved, moved out, re-tracked with no rooms; then moved by its
        //    old row (the mirror path): one set of rooms each time, as TemplatePartRoom holds.
        await tx.templateItem.update({ where: { id: item.id }, data: { scheduleTemplateId: other } })
        const mirrorMoved = await roomsOfItem(tx, item.id)
        const mirrorMovedTemplate = (
          await tx.templateItemRoom.findMany({ where: { templateItemId: item.id }, include: { room: true } })
        ).map(row => row.room.scheduleTemplateId)
        await tx.templateItem.update({ where: { id: item.id }, data: { scheduleTemplateId: null } })
        const mirrorMovedOut = await roomsOfItem(tx, item.id)
        await tx.templateItem.update({
          where: { id: item.id },
          data: { scheduleTemplateId: programme, track: 'Annexe 3', trackOrder: 3 },
        })
        const mirrorRetracked = await roomsOfItem(tx, item.id)
        await tx.templatePart.update({ where: { id: oldPart.id }, data: { scheduleTemplateId: other } })
        const oldRowMove = await roomsOfItem(tx, item.id)
        const oldRowMoveRows = await tx.templateItemRoom.count({ where: { templateItemId: item.id } })
        const oldRowPartRows = await tx.templatePartRoom.count({ where: { templatePartId: oldPart.id } })
        const oldRowTemplate = (
          await tx.templateItemRoom.findMany({ where: { templateItemId: item.id }, include: { room: true } })
        ).map(row => row.room.scheduleTemplateId)
        const mirroredMoves = {
          moved: mirrorMoved,
          movedTemplate: mirrorMovedTemplate,
          movedOut: mirrorMovedOut,
          retracked: mirrorRetracked,
          oldRowMove,
          oldRowMoveRows,
          oldRowPartRows,
          oldRowTemplate,
          programme,
          other,
        }

        // H. A directly written part: main room; a track room plus main; moved to another template: its main room;
        //    moved out: none.
        const plainItem = await tx.templateItem.create({
          data: { name: 'Direct', order: 10, templateId: kind, scheduleTemplateId: programme, congregationId },
        })
        const trackItem = await tx.templateItem.create({
          data: {
            name: 'Track',
            order: 11,
            templateId: kind,
            track: 'Annexe 2',
            trackOrder: 2,
            scheduleTemplateId: programme,
            congregationId,
          },
        })
        const plain = await roomsOfItem(tx, plainItem.id)
        const withTrack = await roomsOfItem(tx, trackItem.id)
        await tx.templateItem.update({ where: { id: trackItem.id }, data: { scheduleTemplateId: other } })
        const moved = await roomsOfItem(tx, trackItem.id)
        const movedRoomOf = (
          await tx.templateItemRoom.findMany({ where: { templateItemId: trackItem.id }, include: { room: true } })
        ).map(row => row.room.scheduleTemplateId)
        await tx.templateItem.update({ where: { id: trackItem.id }, data: { scheduleTemplateId: null } })
        const movedOut = await roomsOfItem(tx, trackItem.id)
        const direct = { plain, withTrack, moved, movedOut, movedRoomOf, other }

        // I. Allowed roles: the app takes a role off an item, the old row then changes its slot: nothing is put back.
        await tx.templatePartAllowedRole.create({
          data: { partId: oldPart.id, roleId: role, asKind: 'speaker', congregationId },
        })
        await tx.templateItemAllowedRole.delete({
          where: { itemId_roleId_slot: { itemId: item.id, roleId: role, slot: 'main' } },
        })
        await tx.$executeRawUnsafe(
          `UPDATE "TemplatePartAllowedRole" SET "asKind" = 'reader' WHERE "partId" = $1`,
          oldPart.id,
        )
        const roleNotPutBack = (
          await tx.templateItemAllowedRole.findMany({ where: { itemId: item.id }, select: { slot: true } })
        ).map(row => row.slot)

        // K. A room merged into the main room (a part placed first in its hall): both parts end in the main room.
        const mergeTemplate = (
          await tx.scheduleTemplate.create({ data: { name: `${stamp}-k`, kind: 'programme', congregationId } })
        ).id
        const laterItem = await tx.templateItem.create({
          data: {
            name: 'Second',
            order: 20,
            track: 'Salle B',
            trackOrder: 2,
            scheduleTemplateId: mergeTemplate,
            congregationId,
          },
        })
        const firstItem = await tx.templateItem.create({
          data: {
            name: 'First',
            order: 21,
            track: 'Salle B',
            trackOrder: 1,
            scheduleTemplateId: mergeTemplate,
            congregationId,
          },
        })
        const mergedRooms = {
          later: await roomsOfItem(tx, laterItem.id),
          first: await roomsOfItem(tx, firstItem.id),
        }

        // J. The item-level merge: a copy (« Deuxième école », its own room) of a part held in « Salle principale ».
        const copyTemplate = (
          await tx.scheduleTemplate.create({ data: { name: `${stamp}-m`, kind: 'programme', congregationId } })
        ).id
        const mainCopy = await tx.templateItem.create({
          data: {
            name: 'Lecture',
            section: 'Joyaux',
            track: 'Salle principale',
            trackOrder: 1,
            order: 1,
            scheduleTemplateId: copyTemplate,
            congregationId,
          },
        })
        const copy = await tx.templateItem.create({
          data: {
            name: 'Lecture',
            section: 'Joyaux',
            track: 'Deuxième école',
            trackOrder: 2,
            order: 2,
            scheduleTemplateId: copyTemplate,
            congregationId,
          },
        })
        const copyItem = await tx.item.create({
          data: { name: 'Lecture', eventId: event.id, templateItemId: copy.id, congregationId },
        })
        const first = (
          await tx.$queryRawUnsafe<{ merge_template_item_copies: number }[]>(
            'SELECT "merge_template_item_copies"($1) AS merge_template_item_copies',
            congregationId,
          )
        )[0].merge_template_item_copies
        const second = (
          await tx.$queryRawUnsafe<{ merge_template_item_copies: number }[]>(
            'SELECT "merge_template_item_copies"($1) AS merge_template_item_copies',
            congregationId,
          )
        )[0].merge_template_item_copies
        const copyGone = (await tx.templateItem.findUnique({ where: { id: copy.id } })) === null
        const repointed = await tx.item.findUniqueOrThrow({ where: { id: copyItem.id } })
        const mergedKept = await roomsOfItem(tx, mainCopy.id)
        const merged = {
          first,
          second,
          copyGone,
          itemRepointed: repointed.templateItemId === mainCopy.id,
          kept: mergedKept,
        }

        // N. An item belongs to its kind or to its schedule template: one of a template no kind uses cannot leave it, and
        //    the template cannot be deleted from under it (the app takes its items first).
        const lone = await tx.scheduleTemplate.create({
          data: { name: `${stamp}-l`, kind: 'programme', congregationId },
        })
        const own = await tx.templateItem.create({
          data: { name: 'Seul', order: 1, scheduleTemplateId: lone.id, congregationId },
        })
        const refused = async (write: () => Promise<unknown>) => {
          await tx.$executeRawUnsafe('SAVEPOINT owner_rule')
          try {
            await write()
            return false
          } catch {
            return true
          } finally {
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT owner_rule')
          }
        }
        const owner = {
          leaveRefused: await refused(() =>
            tx.templateItem.update({ where: { id: own.id }, data: { scheduleTemplateId: null } }),
          ),
          deleteRefused: await refused(() => tx.scheduleTemplate.delete({ where: { id: lone.id } })),
        }

        result = {
          owner,
          followed,
          kept,
          inserted,
          resurrected,
          oldPresetAfterDelete,
          deletedTemplate,
          oldServiceRemains,
          partRooms,
          itemRooms,
          backfill,
          rls: rlsState,
          service: serviceState,
          roomAdded,
          roomRemoved,
          direct,
          mirroredMoves,
          roleNotPutBack,
          merged,
          mergedRooms,
        }
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    return result as Result
  })()
  return memo
}

describe('20261220090000_template_items_by_change', () => {
  it('lets an old row update reach an item still in step with it', async () => {
    const r = await scenarios()
    expect(r.followed).toEqual({ name: 'Lecture 2', durationMin: 5 })
  })

  it('does not overwrite a column the app changed, and follows the others', async () => {
    const r = await scenarios()
    expect(r.kept).toEqual({ name: 'Written by the app', order: 7 })
  })

  it('still creates the item of an inserted old row', async () => {
    const r = await scenarios()
    expect(r.inserted).toEqual({
      legacyPartId: expect.any(Number),
      name: 'Discours',
      scheduleTemplateId: expect.any(Number),
    })
  })

  it('does not bring back an item the app deleted when its old row loses its preset', async () => {
    const r = await scenarios()
    expect(r.resurrected).toBe(0)
    expect(r.oldPresetAfterDelete).toBeNull()
  })

  it('deletes a schedule template no kind uses after its items were deleted, the old rows remaining', async () => {
    const r = await scenarios()
    expect(r.deletedTemplate).toBe(true)
    expect(r.oldServiceRemains).toBe(1)
  })

  it('backfills the item room twin: every mirrored part keeps its rooms, and a replay changes nothing', async () => {
    const r = await scenarios()
    expect(r.partRooms.length).toBeGreaterThan(0)
    expect(r.backfill.emptied).toBe(0)
    expect(r.backfill.firstReplay).toBe(r.partRooms.length)
    expect(r.itemRooms).toEqual(r.partRooms)
    expect(r.backfill.secondReplay).toBe(r.backfill.firstReplay)
  })

  it('isolates the item room twin by congregation, as every tenant table', async () => {
    const r = await scenarios()
    expect(r.rls).toEqual({ forced: true, policies: 1 })
  })

  it('follows a duty in step with its old row, and keeps a name the app wrote', async () => {
    const r = await scenarios()
    expect(r.service).toEqual({ followed: 'Accueil 2', kept: 'Written by the app' })
  })

  it('writes every mirror’s update over every column its insert creates, but the legacy key', () => {
    const columnsOf = (fn: string) => {
      const body = SQL.slice(SQL.indexOf(`FUNCTION "${fn}"()`))
      const insert = body.match(TEMPLATE_INSERT)
      const cased = body.match(TEMPLATE_UPDATE)
      if (!insert || !cased) throw new Error(`no insert or update in ${fn}`)
      const inserted = insert[1].split(',').map(column => column.trim().replace(/"/g, ''))
      const updated = [...cased[1].matchAll(CASE_COLUMN)].map(match => match[1])
      return { inserted: inserted.filter(column => !column.startsWith('legacy')).sort(), updated: updated.sort() }
    }
    for (const fn of ['mirror_template_part', 'mirror_template_service_part']) {
      const { inserted, updated } = columnsOf(fn)
      expect(updated).toEqual(inserted)
    }
  })

  it('follows an old room row inserted and deleted', async () => {
    const r = await scenarios()
    expect(r.roomAdded).toEqual(['Annexe', 'main'])
    expect(r.roomRemoved).toEqual(['main'])
  })

  it('holds a directly written part in its rooms, the track room with the main room, and moves them with it', async () => {
    const r = await scenarios()
    expect(r.direct.plain).toEqual(['main'])
    expect(r.direct.withTrack).toEqual(['Annexe 2', 'main'])
    expect(r.direct.moved).toEqual(['main'])
    expect(r.direct.movedRoomOf).toEqual([r.direct.other])
    expect(r.direct.movedOut).toEqual([])
  })

  it('holds a mirrored part written on its item in its rooms: moved, moved out, re-tracked with no rooms', async () => {
    const { mirroredMoves: m } = await scenarios()
    expect(m.moved).toEqual(['main'])
    expect(m.movedTemplate).toEqual([m.other])
    expect(m.movedOut).toEqual([])
    expect(m.retracked).toEqual(['Annexe 3', 'main'])
  })

  it('keeps one set of rooms when its old row moves it, as TemplatePartRoom does', async () => {
    const { mirroredMoves: m } = await scenarios()
    expect(m.oldRowMove).toEqual(['main'])
    expect(m.oldRowMoveRows).toBe(1)
    expect(m.oldRowPartRows).toBe(1)
    expect(m.oldRowTemplate).toEqual([m.other])
  })

  it('does not put back a role the app took off an item when its old row changes slot', async () => {
    const r = await scenarios()
    expect(r.roleNotPutBack).toEqual([])
  })

  it('merges a room into the main room without losing a part from it', async () => {
    const r = await scenarios()
    expect(r.mergedRooms).toEqual({ later: ['main'], first: ['main'] })
  })

  it('merges item copies into one kept item, repoints what pointed at a copy, and is idempotent', async () => {
    const r = await scenarios()
    expect(r.merged.first).toBe(1)
    expect(r.merged.second).toBe(0)
    expect(r.merged.copyGone).toBe(true)
    expect(r.merged.itemRepointed).toBe(true)
    expect(r.merged.kept).toEqual(['Deuxième école', 'main'])
  })

  it('keeps every item owned: one of a template no kind uses cannot leave it, nor the template go from under it', async () => {
    const r = await scenarios()
    expect(r.owner).toEqual({ leaveRefused: true, deleteRefused: true })
  })
})

// The deletes of the mirrors (header, 3, as a contract): an old row's deletion never removes an item the app moved on
// from. Each scenario runs in a transaction of its own, rolled back.
async function rolledBack<T>(fn: (tx: PrismaClient, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await db.$transaction(async t => {
      const tx = t as unknown as PrismaClient
      const stamp = `tibd-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      result = await fn(tx, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return result as T
}

/** A kind with one programme schedule template, one part of it written as the old code writes it, and a role on it. */
async function kindWithPart(tx: PrismaClient, congregationId: number, stamp: string) {
  const programme = (
    await tx.scheduleTemplate.create({ data: { name: `${stamp}-p`, kind: 'programme', congregationId } })
  ).id
  const kind = (await tx.eventTemplate.create({ data: { name: stamp, key: stamp, congregationId } })).id
  const role = (await tx.role.create({ data: { key: `r-${stamp}`, name: 'r', congregationId } })).id
  const part = await tx.templatePart.create({
    data: { name: 'Lecture', order: 1, templateId: kind, scheduleTemplateId: programme, congregationId },
  })
  await tx.templatePartAllowedRole.create({
    data: { partId: part.id, roleId: role, asKind: 'speaker', congregationId },
  })
  const item = await tx.templateItem.findFirstOrThrow({ where: { legacyPartId: part.id } })
  return { programme, kind, role, part, item }
}

describe('the mirrors’ deletes never remove an item the app moved on from', () => {
  it('keeps an item detached from its kind, with its roles and rooms, when the kind is deleted', async () => {
    const kept = await rolledBack(async (tx, congregationId) => {
      const { programme, kind, role, item } = await kindWithPart(tx, congregationId, `tibd-a-${congregationId}`)
      // The app moves the item out of the kind, kept by the schedule template.
      await tx.templateItem.update({ where: { id: item.id }, data: { templateId: null } })
      const roomsBefore = await tx.templateItemRoom.count({ where: { templateItemId: item.id } })
      await tx.eventTemplate.delete({ where: { id: kind } })
      const after = await tx.templateItem.findUnique({ where: { id: item.id } })
      const roles = await tx.templateItemAllowedRole.count({ where: { itemId: item.id, roleId: role } })
      const rooms = await tx.templateItemRoom.count({ where: { templateItemId: item.id } })
      return {
        exists: after != null,
        scheduleTemplateId: after?.scheduleTemplateId,
        programme,
        roles,
        rooms,
        roomsBefore,
      }
    })
    expect(kept.exists).toBe(true)
    expect(kept.scheduleTemplateId).toBe(kept.programme)
    expect(kept.roles).toBe(1)
    expect(kept.roomsBefore).toBeGreaterThan(0)
    expect(kept.rooms).toBe(kept.roomsBefore)
  })

  it('removes an item still of the kind when the kind is deleted', async () => {
    const gone = await rolledBack(async (tx, congregationId) => {
      const { kind, item } = await kindWithPart(tx, congregationId, `tibd-b-${congregationId}`)
      await tx.eventTemplate.delete({ where: { id: kind } })
      return (await tx.templateItem.findUnique({ where: { id: item.id } })) === null
    })
    expect(gone).toBe(true)
  })

  it('removes the item of an in-step old row deleted by an old-image writer', async () => {
    const gone = await rolledBack(async (tx, congregationId) => {
      const { part } = await kindWithPart(tx, congregationId, `tibd-c-${congregationId}`)
      await tx.templatePart.delete({ where: { id: part.id } })
      return (await tx.templateItem.count({ where: { legacyPartId: part.id } })) === 0
    })
    expect(gone).toBe(true)
  })

  it('still removes a role of the item when its old allowed-role row is deleted directly', async () => {
    const roles = await rolledBack(async (tx, congregationId) => {
      const { part, role, item } = await kindWithPart(tx, congregationId, `tibd-d-${congregationId}`)
      await tx.templatePartAllowedRole.deleteMany({ where: { partId: part.id, roleId: role } })
      return tx.templateItemAllowedRole.count({ where: { itemId: item.id, roleId: role } })
    })
    expect(roles).toBe(0)
  })

  it('still removes a room of the item when its old room row is deleted directly', async () => {
    const rooms = await rolledBack(async (tx, congregationId) => {
      const { programme, part, item } = await kindWithPart(tx, congregationId, `tibd-e-${congregationId}`)
      const room = await tx.scheduleTemplateRoom.create({
        data: { name: 'Salle 2', order: 1, scheduleTemplateId: programme, congregationId },
      })
      await tx.templatePartRoom.create({ data: { templatePartId: part.id, roomId: room.id, congregationId } })
      const before = await tx.templateItemRoom.count({ where: { templateItemId: item.id, roomId: room.id } })
      await tx.templatePartRoom.deleteMany({ where: { templatePartId: part.id, roomId: room.id } })
      const after = await tx.templateItemRoom.count({ where: { templateItemId: item.id, roomId: room.id } })
      return { before, after }
    })
    expect(rooms.before).toBe(1)
    expect(rooms.after).toBe(0)
  })

  it('a room row of an old part whose item the app moved to another template never reaches that item', async () => {
    const moved = await rolledBack(async (tx, congregationId) => {
      const { programme, part, item } = await kindWithPart(tx, congregationId, `tibd-f-${congregationId}`)
      const other = (
        await tx.scheduleTemplate.create({
          data: { name: `tibd-f-${congregationId}-o`, kind: 'programme', congregationId },
        })
      ).id
      const dedans = await tx.scheduleTemplateRoom.create({
        data: { name: 'Dedans', order: 1, scheduleTemplateId: programme, congregationId },
      })
      // The app moves the item to another programme template: diverged from its old row, which stays in `programme`.
      await tx.templateItem.update({ where: { id: item.id }, data: { scheduleTemplateId: other } })
      const before = await roomsOfItem(tx, item.id)
      await tx.templatePartRoom.create({ data: { templatePartId: part.id, roomId: dedans.id, congregationId } })
      const after = await roomsOfItem(tx, item.id)
      return { before, after }
    })
    expect(moved.after).toEqual(moved.before)
    expect(moved.after).not.toContain('Dedans')
  })

  it('an old room row reaches an item the app placed in that room’s template, though the old row names no template', async () => {
    const reached = await rolledBack(async (tx, congregationId) => {
      const { programme, kind } = await kindWithPart(tx, congregationId, `tibd-g-${congregationId}`)
      // An old row written with no schedule template (as the previous image wrote it), its item placed by the app.
      const bare = await tx.templatePart.create({
        data: { name: 'Bare', order: 2, templateId: kind, congregationId },
      })
      const placed = await tx.templateItem.findFirstOrThrow({ where: { legacyPartId: bare.id } })
      await tx.templateItem.update({ where: { id: placed.id }, data: { scheduleTemplateId: programme } })
      const annexe = await tx.scheduleTemplateRoom.create({
        data: { name: 'Annexe G', order: 1, scheduleTemplateId: programme, congregationId },
      })
      await tx.templatePartRoom.create({ data: { templatePartId: bare.id, roomId: annexe.id, congregationId } })
      return roomsOfItem(tx, placed.id)
    })
    expect(reached).toContain('Annexe G')
  })
})

// The room mirror is created before the backfill replays, so a room deleted while the backfill runs is mirrored, not
// missed (the migration's own order, read from the shipped file).
describe('the migration file’s order', () => {
  it('creates the TemplatePartRoom mirror before its backfill', () => {
    const trigger = SQL.indexOf('CREATE TRIGGER "TemplatePartRoom_mirror"')
    expect(trigger).toBeGreaterThan(-1)
    expect(trigger).toBeLessThan(BACKFILL_START)
  })
})
