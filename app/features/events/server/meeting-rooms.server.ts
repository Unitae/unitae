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
 * its main room's copy so the notice still finds a part.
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
  const rows = await db.itemRoom.findMany({
    where: { roomId: room.id, congregationId },
    select: {
      id: true,
      assigneeId: true,
      assistantId: true,
      externalSpeakerId: true,
      item: { select: { id: true, name: true, section: true, order: true, _count: { select: { rooms: true } } } },
    },
    orderBy: { item: { order: 'asc' } },
  })
  // Lock every part first, in a stable order, as assignPart does: an assignment at the same moment waits.
  for (const id of [...new Set(rows.map(row => row.item.id))].sort((a, b) => a - b)) {
    await db.$queryRaw`SELECT "id" FROM "Item" WHERE "id" = ${id} AND "congregationId" = ${congregationId} FOR UPDATE`
  }

  const freed: FreedPart[] = []
  const copies: number[] = []
  for (const row of rows) {
    const copy = row.item._count.rooms === 1
    const held = row.assigneeId != null || row.assistantId != null || row.externalSpeakerId != null
    if (copy) copies.push(row.item.id)
    if (!held) continue
    const shownAs = copy ? await mainCopyOf(db, room.scheduleId, row.item, congregationId) : row.item.id
    freed.push({
      itemId: shownAs ?? row.item.id,
      name: row.item.name,
      rooms: [{ roomId: room.id, previousAssigneeId: row.assigneeId, previousAssistantId: row.assistantId }],
    })
  }
  const kept = rows.filter(row => !copies.includes(row.item.id))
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
