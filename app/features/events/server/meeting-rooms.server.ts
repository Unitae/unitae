import { isSameRoom } from '~/features/events/model/part-rooms'
import type { FreedPart } from '~/features/events/server/meeting-part-rooms.server'
import { cancelPendingAssignmentNotices } from '~/features/events/server/notify-assignment.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// « Salles de cette réunion » (design « TourA-Salles-Planning », decided 2026-11-28): one meeting's rooms, renamed or
// taken out for that meeting only; the template and the other meetings keep theirs. The main room is neither.

const ROOM = { id: true, key: true, name: true, scheduleId: true, schedule: { select: { kind: true } } } as const

/** A room of this programme (the route's): a room of another schedule is not found. */
async function meetingRoom(db: TransactionClient, room: MeetingRoomRef, congregationId: number) {
  const found = await db.scheduleRoom.findFirst({
    where: { id: room.roomId, scheduleId: room.scheduleId, congregationId },
    select: ROOM,
  })
  return found?.schedule.kind === 'programme' ? found : null
}

/** A room as the route names it: its id, in the schedule of the URL. */
export interface MeetingRoomRef {
  scheduleId: number
  roomId: number
}

export type RenameMeetingRoomOutcome = { outcome: 'renamed' | 'unchanged' | 'taken' | 'main' | 'not-found' | 'empty' }

/** Renames a room on this meeting only (« Renommer pour cette réunion »); a name another of its rooms has is refused. */
export async function renameMeetingRoom(
  db: TransactionClient,
  ref: MeetingRoomRef,
  wanted: string,
  congregationId: number,
  actorId: number,
): Promise<RenameMeetingRoomOutcome> {
  const room = await meetingRoom(db, ref, congregationId)
  if (room == null) return { outcome: 'not-found' }
  if (room.key === 'main') return { outcome: 'main' }
  const name = sanitizeText(wanted).trim()
  if (name === '') return { outcome: 'empty' }
  if (name === room.name) return { outcome: 'unchanged' }
  const others = await db.scheduleRoom.findMany({
    where: { scheduleId: room.scheduleId, congregationId, id: { not: room.id } },
    select: { key: true, name: true },
  })
  // The same room whatever its case and spaces, as the cadence reads rooms (isSameRoom).
  // The main room's name counts too: two rooms of a meeting never read the same.
  if (others.some(other => isSameRoom({ key: null, name: other.name }, { key: null, name })))
    return { outcome: 'taken' }
  await db.scheduleRoom.update({ where: { id_congregationId: { id: room.id, congregationId } }, data: { name } })
  audit({
    action: AuditAction.ScheduleRoomsChanged,
    congregationId,
    actorId,
    entityType: 'ScheduleRoom',
    entityId: room.id,
    metadata: { scheduleId: room.scheduleId, renamed: { from: room.name, to: name } },
  })
  return { outcome: 'renamed' }
}

export type RemoveMeetingRoomOutcome = { outcome: 'removed'; freed: FreedPart[] } | { outcome: 'main' | 'not-found' }

/**
 * Takes a room out of this meeting (« Retirer de cette réunion »): out of every part held there at once, freeing who
 * held it (the caller tells them, on a published schedule), then the room goes. A part held there and in other rooms
 * keeps its others; an older meeting's copy in that room is that part's place there, and goes with it, reported under
 * its main room's copy so the notice still finds a part; a part found in that room alone moves to the main room.
 */
export async function removeMeetingRoom(
  db: TransactionClient,
  ref: MeetingRoomRef,
  congregationId: number,
  actorId: number,
): Promise<RemoveMeetingRoomOutcome> {
  const room = await meetingRoom(db, ref, congregationId)
  if (room == null) return { outcome: 'not-found' }
  if (room.key === 'main') return { outcome: 'main' }
  const rows = await lockRoomAndRows(db, room.id, congregationId)
  if (rows == null) return { outcome: 'not-found' }

  const { freed, copies, alone } = await sortRows(db, room, rows, congregationId)
  // A part found in that room alone moves to the main room with who holds it, as « Où » always keeps the main room: its
  // track cleared, the item's trigger takes its row there.
  if (alone.length > 0) {
    await db.item.updateMany({
      where: { id: { in: alone }, congregationId },
      data: { track: '', trackOrder: null, updatedAt: new Date() },
    })
  }
  const kept = rows.filter(row => !copies.includes(row.item.id) && !alone.includes(row.item.id))
  await db.itemRoom.deleteMany({ where: { id: { in: kept.map(row => row.id) }, congregationId } })
  if (kept.length > 0) {
    await db.item.updateMany({
      where: { id: { in: kept.map(row => row.item.id) }, congregationId },
      data: { updatedAt: new Date() },
    })
  }
  if (copies.length > 0) {
    await cancelPendingAssignmentNotices(db, congregationId, copies)
    await db.item.deleteMany({ where: { id: { in: copies }, congregationId } })
  }
  await db.scheduleRoom.deleteMany({ where: { id: room.id, congregationId } })

  audit({
    action: AuditAction.ScheduleRoomsChanged,
    congregationId,
    actorId,
    entityType: 'ScheduleRoom',
    entityId: room.id,
    metadata: { scheduleId: room.scheduleId, removed: room.name, parts: rows.map(row => row.item.id) },
  })
  return { outcome: 'removed', freed }
}

/**
 * The room's rows, with the room and their parts locked: the parts first (as assignPart does: an assignment at the same
 * moment waits), then the room (a row being put in it waits, and one after fails on its key instead of going with the
 * room), then the rows read again; when that found a part that came in meanwhile, it is locked and the rows read once
 * more, final now that none can enter. Null when the room went meanwhile. A single-part writer takes them in this order
 * too, but a part found only by the second read is locked after the room: its writer taking the room in turn (a prune,
 * a fold), a transaction changing several parts, or a room's renumbering can still deadlock with it, loudly (40P01).
 */
async function lockRoomAndRows(db: TransactionClient, roomId: number, congregationId: number) {
  const read = () =>
    db.itemRoom.findMany({
      where: { roomId, congregationId },
      select: {
        id: true,
        assigneeId: true,
        assistantId: true,
        externalSpeakerId: true,
        item: { select: { id: true, name: true, section: true, order: true, _count: { select: { rooms: true } } } },
      },
      orderBy: { item: { order: 'asc' } },
    })
  const locked = new Set<number>()
  /** Locks the rows' parts not locked yet; whether there were any. */
  const lockParts = async (rows: Awaited<ReturnType<typeof read>>) => {
    let more = false
    for (const id of [...new Set(rows.map(row => row.item.id))].sort((a, b) => a - b)) {
      if (locked.has(id)) continue
      await db.$queryRaw`SELECT "id" FROM "Item" WHERE "id" = ${id} AND "congregationId" = ${congregationId} FOR UPDATE`
      locked.add(id)
      more = true
    }
    return more
  }
  await lockParts(await read())
  const held = await db.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "ScheduleRoom" WHERE "id" = ${roomId} AND "congregationId" = ${congregationId} FOR UPDATE`
  if (held.length === 0) return null
  // A part put in the room before it was locked (its writer committed: its key held the room until then): locked too,
  // and its rows read again, in case a later writer of that part changed them before the lock.
  const rows = await read()
  return (await lockParts(rows)) ? read() : rows
}

type RoomRow = {
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  item: { id: number; name: string; section: string; order: number; _count: { rooms: number } }
}

/**
 * What taking a room out does to each of its parts: a part held in other rooms loses it; an older meeting's copy, beside
 * its main room's, goes; a part found in that room alone stays (moved to the main room). Who a part leaving the room
 * frees, under the part a notice can still find.
 */
async function sortRows(
  db: TransactionClient,
  room: { id: number; scheduleId: number; name: string | null },
  rows: RoomRow[],
  congregationId: number,
) {
  const freed: FreedPart[] = []
  const copies: number[] = []
  const alone: number[] = []
  for (const row of rows) {
    const only = row.item._count.rooms === 1
    const mainCopy = only ? await mainCopyOf(db, room.scheduleId, row.item, congregationId) : null
    if (only && mainCopy == null) {
      alone.push(row.item.id)
      continue
    }
    if (mainCopy != null) copies.push(row.item.id)
    if (row.assigneeId == null && row.assistantId == null && row.externalSpeakerId == null) continue
    freed.push({
      itemId: mainCopy ?? row.item.id,
      name: row.item.name,
      rooms: [
        {
          roomId: room.id,
          room: { name: room.name, isMain: false },
          previousAssigneeId: row.assigneeId,
          previousAssistantId: row.assistantId,
        },
      ],
    })
  }
  return { freed, copies, alone }
}

/** The main room's copy of an older meeting's part: the copy beside it in its section and order, in the main room. */
async function mainCopyOf(
  db: TransactionClient,
  scheduleId: number,
  item: { id: number; section: string; order: number },
  congregationId: number,
) {
  const main = await db.item.findFirst({
    where: {
      scheduleId,
      section: item.section,
      order: item.order,
      congregationId,
      id: { not: item.id },
      rooms: { some: { room: { key: 'main' } } },
    },
    select: { id: true },
  })
  return main?.id ?? null
}
