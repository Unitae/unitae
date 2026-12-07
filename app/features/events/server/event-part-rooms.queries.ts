import type { MeetingPartPlace, MeetingPlaces, RoomHolder } from '~/features/events/model/part-places'
import type { EventPartRooms, PartRoomView } from '~/features/events/model/part-room-view'
import { type NoticeRoom, partsInRooms, roomBeingAssigned } from '~/features/events/model/part-rooms'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import { PART_ITEM_ORDER, PART_ITEMS } from '~/features/events/server/item-projection.server'
import { ITEM_ROOMS } from '~/features/events/server/item-rooms.queries'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EXTERNAL_SPEAKER_LABEL_SELECT } from '~/shared/utils/external-speaker-label'
import { formatPersonName } from '~/shared/utils/format-person-name'

// The meeting page's rooms (board « TourA-Salles-Reunion »): a part held in several rooms is one
// line, then a line per room with its people. Read beside getEventProgramme, whose shape stays: the page draws a part's
// rooms from here, and leaves out the copies that join a part (today's writers' shape).

const PERSON = { select: { id: true, firstname: true, lastname: true } } as const
const HOLDER = { firstname: true, lastname: true, isMale: true } as const
const SPEAKER = { select: { id: true, archivedAt: true, ...EXTERNAL_SPEAKER_LABEL_SELECT } } as const

/**
 * Each part held in several rooms, by the id of the item the page shows it with (its main room's), its rooms in the
 * schedule's order; and the copies that join a part, for the page to show it once. A part for everyone is not listed.
 */
export async function listEventPartRooms(
  db: TransactionClient,
  eventId: number,
  congregationId: number,
): Promise<EventPartRooms> {
  const items = await db.item.findMany({
    where: { eventId, congregationId, ...PART_ITEMS },
    select: {
      id: true,
      scheduleId: true,
      section: true,
      order: true,
      name: true,
      track: true,
      trackOrder: true,
      assigneeId: true,
      assistantId: true,
      externalSpeakerId: true,
      hasConflict: true,
      assignee: PERSON,
      assistant: PERSON,
      externalSpeaker: SPEAKER,
      rooms: { select: { ...ITEM_ROOMS.rooms.select, assignee: PERSON, assistant: PERSON, externalSpeaker: SPEAKER } },
    },
    orderBy: PART_ITEM_ORDER,
  })
  const rooms: Record<number, PartRoomView[]> = {}
  const joined: number[] = []
  for (const part of partsInRooms(items)) {
    if (!part.parallel) continue
    rooms[part.part.id] = part.rooms.map(line => {
      const item = part.items.find(each => each.id === line.itemId)
      // Its row's people when read (the one-item-per-room shape), else the copy's own (read before rooms).
      const held = item?.rooms.find(row => row.id === line.rowId) ?? item
      return {
        room: line.room,
        roomId: line.roomId,
        isMain: line.isMain,
        order: line.roomOrder,
        itemId: line.itemId,
        assignee: held?.assignee ?? null,
        assistant: held?.assistant ?? null,
        externalSpeaker: held?.externalSpeaker ?? null,
        hasConflict: line.hasConflict,
      }
    })
    joined.push(...part.items.filter(each => each.id !== part.part.id).map(each => each.id))
  }
  return { rooms, joined }
}

/**
 * « Où » on « Modifier le planning » (design « TourA-Salles-Planning »): the programme's rooms, the main one first, and
 * each part's rooms with who holds them. A part outside the main room, or the main room's copy beside copies in its
 * place, is an older meeting's copy (setMeetingPartRooms leaves it as it is).
 */
export async function meetingPartPlaces(
  db: TransactionClient,
  scheduleId: number | null,
  congregationId: number,
): Promise<MeetingPlaces> {
  if (scheduleId == null) return { rooms: [], parts: {}, published: false }
  // One query at a time: the transaction client runs one query at a time.
  const schedule = await db.schedule.findFirst({
    where: { id: scheduleId, congregationId },
    select: { status: true },
  })
  const rooms = await db.scheduleRoom.findMany({
    where: { scheduleId, congregationId },
    select: { id: true, key: true, name: true },
    orderBy: { order: 'asc' },
  })
  const items = await db.item.findMany({
    where: { scheduleId, congregationId },
    select: {
      id: true,
      section: true,
      order: true,
      trackOrder: true,
      rooms: {
        select: {
          roomId: true,
          assignee: { select: HOLDER },
          assistant: { select: HOLDER },
          externalSpeaker: { select: { name: true } },
        },
      },
    },
  })
  const mainId = rooms.find(room => room.key === 'main')?.id
  const holds = (item: (typeof items)[number]) => item.rooms.some(row => row.roomId === mainId)
  const outside = items.filter(item => !holds(item))
  const parts: Record<number, MeetingPartPlace> = {}
  for (const item of items) {
    const copied = item.trackOrder != null && item.rooms.length === 1
    const copy =
      !holds(item) || (copied && outside.some(other => other.section === item.section && other.order === item.order))
    const holders: Record<number, RoomHolder[]> = {}
    for (const row of item.rooms) {
      const members = [row.assignee, row.assistant].flatMap(person =>
        person == null ? [] : [{ name: formatPersonName(person), isMale: person.isMale }],
      )
      const speaker = row.externalSpeaker == null ? [] : [{ name: row.externalSpeaker.name, isMale: true }]
      holders[row.roomId] = [...members, ...speaker]
    }
    parts[item.id] = { roomIds: item.rooms.map(row => row.roomId), holders, copy }
  }
  return {
    rooms: rooms.map(room => ({ id: room.id, name: room.name, isMain: room.key === 'main' })),
    parts,
    published: schedule?.status === ScheduleStatus.Published,
  }
}

/**
 * A part as its notice names it (decided 2026-11-28): its name, and the room assigned or freed when it is held in
 * several (chosen as the write chooses it, roomBeingAssigned), which the e-mail names in its reader's language. Null
 * when there is no such part.
 */
export async function noticeOf(
  db: TransactionClient,
  itemId: number,
  roomId: number | null,
  congregationId: number,
): Promise<{ name: string; room?: NoticeRoom } | null> {
  const item = await db.item.findFirst({
    where: { id: itemId, congregationId },
    select: { name: true, rooms: { select: { roomId: true, room: { select: { name: true, key: true } } } } },
  })
  if (item == null) return null
  if (item.rooms.length < 2) return { name: item.name }
  const row = roomBeingAssigned(item.rooms, roomId)
  return row == null
    ? { name: item.name }
    : { name: item.name, room: { name: row.room.name, isMain: row.room.key === 'main' } }
}
