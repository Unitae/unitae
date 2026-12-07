import type { NoticeRoom } from '~/features/events/model/part-rooms'
import { isSameRoom } from '~/features/events/model/part-rooms'
import { lockItemRow } from '~/features/events/server/event-part-assignments.server'
import { PART_ITEMS } from '~/features/events/server/item-projection.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

/** What « Où » sends for a meeting's part: the rooms ticked besides the main one, and rooms named for this meeting. */
export interface MeetingPartRooms {
  roomIds: number[]
  newRooms: string[]
}

/** Who held a room a part left: notified as unassigned when the schedule is published. */
export interface FreedRoom {
  roomId: number
  /** The room left, which its notice names (« Lecture — Salle B »); absent if it could not be read. */
  room?: NoticeRoom
  previousAssigneeId: number | null
  previousAssistantId: number | null
}

/** The rooms a part's save took it out of, with who held them: told they are unassigned on a published schedule. */
export interface FreedPart {
  itemId: number
  name: string
  rooms: FreedRoom[]
}

export type MeetingPartRoomsOutcome =
  | { outcome: 'saved'; freed: FreedRoom[] }
  // `copy`: a part of a meeting created before , an item per room; its rooms are its copies until they are merged.
  | { outcome: 'not-found' | 'foreign-room' | 'copy' }

/**
 * « Où » on one meeting's part (design « TourA-Salles-Planning », decided 2026-11-28): its rows are the rooms ticked,
 * the main room always among them. A room it leaves frees who held it there (the caller tells them, on a published
 * schedule); a room no part is in any more leaves the meeting. A new room is the meeting's own, after its rooms; one
 * named as a room the meeting has is that room. The template and the other meetings stay as they are.
 */
export async function setMeetingPartRooms(
  db: TransactionClient,
  itemId: number,
  wanted: MeetingPartRooms,
  congregationId: number,
  actorId: number,
): Promise<MeetingPartRoomsOutcome> {
  // As assignPart and unassignPart: a room assigned at the same moment is written before or after, never lost.
  await lockItemRow(db, itemId, congregationId)
  const item = await db.item.findFirst({
    where: { id: itemId, congregationId, ...PART_ITEMS },
    select: {
      scheduleId: true,
      section: true,
      order: true,
      trackOrder: true,
      rooms: { select: { id: true, roomId: true, assigneeId: true, assistantId: true, externalSpeakerId: true } },
    },
  })
  if (item?.scheduleId == null) return { outcome: 'not-found' }
  const scheduleId = item.scheduleId
  const rooms = await db.scheduleRoom.findMany({
    where: { scheduleId, congregationId },
    select: { id: true, key: true, name: true, order: true },
  })
  const main = rooms.find(room => room.key === 'main')
  if (main == null || (await isCopy(db, item, main.id, congregationId))) return { outcome: 'copy' }
  if (wanted.roomIds.some(id => !rooms.some(room => room.id === id))) return { outcome: 'foreign-room' }

  const held = new Set([main.id, ...wanted.roomIds])
  let last = Math.max(...rooms.map(room => room.order))
  const names = wanted.newRooms.map(each => sanitizeText(each).trim()).filter(each => each !== '')
  for (const name of names) {
    // The same room whatever its case and spaces, as the cadence reads rooms (isSameRoom).
    const known = rooms.find(room => isSameRoom(room, { key: null, name }))
    if (known != null) {
      held.add(known.id)
      continue
    }
    last += 1
    const made = await db.scheduleRoom.create({
      data: { name, order: last, scheduleId, congregationId },
      select: { id: true, key: true, name: true, order: true },
    })
    rooms.push(made)
    held.add(made.id)
  }

  const left = item.rooms.filter(row => !held.has(row.roomId))
  const joined = [...held].filter(roomId => !item.rooms.some(row => row.roomId === roomId))
  if (left.length === 0 && joined.length === 0) return { outcome: 'saved', freed: [] }
  if (left.length > 0) {
    await db.itemRoom.deleteMany({ where: { id: { in: left.map(row => row.id) }, congregationId } })
  }
  for (const roomId of joined) {
    await db.itemRoom.create({ data: { itemId, roomId, congregationId } })
  }
  // The board and the calendar feed read the item's updatedAt; then a room left empty leaves the meeting.
  await db.item.update({
    where: { id_congregationId: { id: itemId, congregationId } },
    data: { updatedAt: new Date() },
  })
  await db.$executeRaw`SELECT "prune_schedule_rooms"(${scheduleId}::int)`

  audit({
    action: AuditAction.ScheduleRoomsChanged,
    congregationId,
    actorId,
    entityType: 'Item',
    entityId: itemId,
    metadata: { scheduleId, joined, left: left.map(row => row.roomId) },
  })
  const freed = left
    .filter(row => row.assigneeId != null || row.assistantId != null || row.externalSpeakerId != null)
    .map(row => {
      const freedRoom = rooms.find(each => each.id === row.roomId)
      const room = freedRoom == null ? undefined : { name: freedRoom.name, isMain: freedRoom.key === 'main' }
      return { roomId: row.roomId, room, previousAssigneeId: row.assigneeId, previousAssistantId: row.assistantId }
    })
  return { outcome: 'saved', freed }
}

/**
 * Whether a part is one of an older meeting's copies (an item per room): outside the main room, or the main room's
 * copy beside others sharing its section and order. A part created since the rooms arrived is one item, alone in its place.
 */
async function isCopy(
  db: TransactionClient,
  item: {
    scheduleId: number
    section: string
    order: number
    trackOrder: number | null
    rooms: { roomId: number }[]
  },
  mainId: number,
  congregationId: number,
) {
  if (!item.rooms.some(row => row.roomId === mainId)) return true
  if (item.trackOrder == null || item.rooms.length > 1) return false
  const siblings = await db.item.count({
    where: {
      scheduleId: item.scheduleId,
      section: item.section,
      order: item.order,
      trackOrder: { not: null },
      congregationId,
      rooms: { none: { roomId: mainId } },
    },
  })
  return siblings > 0
}
