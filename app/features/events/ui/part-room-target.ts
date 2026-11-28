import type { PartRoomView } from '~/features/events/model/part-room-view'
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
