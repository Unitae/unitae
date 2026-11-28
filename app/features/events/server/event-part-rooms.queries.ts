import type { EventPartRooms, PartRoomView } from '~/features/events/model/part-room-view'
import { partsInRooms } from '~/features/events/model/part-rooms'
import { PART_ITEM_ORDER, PART_ITEMS } from '~/features/events/server/item-projection.server'
import { ITEM_ROOMS } from '~/features/events/server/item-rooms.queries'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EXTERNAL_SPEAKER_LABEL_SELECT } from '~/shared/utils/external-speaker-label'

// The meeting page's rooms (parallel rooms R4, board « TourA-Salles-Reunion »): a part held in several rooms is one
// line, then a line per room with its people. Read beside getEventProgramme, whose shape stays: the page draws a part's
// rooms from here, and leaves out the copies that join a part (today's writers' shape).

const PERSON = { select: { id: true, firstname: true, lastname: true } } as const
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
      // Its row's people when read (R4's shape), else the copy's own (read before rooms).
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
 * Of these items, the ones held in several rooms themselves (parallel rooms R4: a row each), whose « Salle » and order
 * a save keeps (updatePartAssignment). An older meeting's copies are each in one room, and still move with them.
 */
export async function itemsHeldInRooms(db: TransactionClient, itemIds: number[], congregationId: number) {
  if (itemIds.length === 0) return new Set<number>()
  const rows = await db.itemRoom.findMany({
    where: { itemId: { in: itemIds }, congregationId },
    select: { itemId: true },
  })
  const held = new Map<number, number>()
  for (const { itemId } of rows) held.set(itemId, (held.get(itemId) ?? 0) + 1)
  return new Set([...held].filter(([, count]) => count > 1).map(([itemId]) => itemId))
}
