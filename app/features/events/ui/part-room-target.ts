import type { EventPartRooms, PartRoomView } from '~/features/events/model/part-room-view'
import type { AssignedPart } from './EventAssignmentsPanel'

/**
 * A part as one of its rooms holds it (parallel rooms R4): the item that room is written on, the room an assignment
 * there writes, its name where the part's room goes (the assignment editor's subtitle), and its people.
 */
export function partInRoom<P extends AssignedPart>(part: P, room: PartRoomView): P {
  return {
    ...part,
    id: room.itemId,
    roomId: room.roomId,
    track: room.room,
    assigneeId: room.assignee?.id ?? null,
    assistantId: room.assistant?.id ?? null,
    externalSpeakerId: room.externalSpeaker?.id ?? null,
    assignee: room.assignee,
    assistant: room.assistant,
    externalSpeaker: room.externalSpeaker,
    hasConflict: room.hasConflict,
  }
}

/** The part open in the assignment editor as its room being assigned holds it, when that room is one of its own. */
export function asOpenedIn<P extends AssignedPart>(part: P | undefined, room: PartRoomView | null): P | undefined {
  return part != null && room?.itemId === part.id ? partInRoom(part, room) : part
}

/** The room of a part held in several rooms that an item and a room name (the editor's target), if any. */
export function roomOf(rooms: EventPartRooms | undefined, itemId: number, roomId: number | null | undefined) {
  if (roomId == null) return null
  for (const lines of Object.values(rooms?.rooms ?? {})) {
    const found = lines.find(line => line.itemId === itemId && line.roomId === roomId)
    if (found != null) return found
  }
  return null
}

/** A stop of the ↑ ↓ walk through the parts: a part, or a room of a part held in several (each its own stop). */
export interface PartStop {
  itemId: number
  room: PartRoomView | null
}

/** The parts as the page lists them, a stop per room of a part held in several, its joined copies not stops of their own. */
export function partStops(parts: readonly { id: number }[], rooms: EventPartRooms | undefined): PartStop[] {
  return parts
    .filter(part => !(rooms?.joined ?? []).includes(part.id))
    .flatMap((part): PartStop[] => {
      const lines = rooms?.rooms[part.id]
      return lines == null ? [{ itemId: part.id, room: null }] : lines.map(room => ({ itemId: room.itemId, room }))
    })
}
