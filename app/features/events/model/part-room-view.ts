// One room of a part held in several rooms, as the meeting page shows it (parallel rooms R4, board
// « TourA-Salles-Reunion »): where, who, and the item and room an assignment there writes.

export interface PartRoomPerson {
  id: number
  firstname: string | null
  lastname: string | null
}

export interface PartRoomView {
  /** Its name as the page writes it (an unnamed main room is « Salle principale »). */
  room: string
  /** The room an assignment writes (its row's); null on a copy read before rooms, whose item stands for it. */
  roomId: number | null
  isMain: boolean
  /** Its place among the meeting's rooms, the main room 0: the S-89's room box. */
  order: number
  /** The item an assignment there writes: the copy's, or the part's for every room from R4. */
  itemId: number
  assignee: PartRoomPerson | null
  assistant: PartRoomPerson | null
  externalSpeaker: {
    id: number
    archivedAt: Date | string | null
    name: string
    anonymizedAt: Date | string | null
    speakerCongregation: { name: string } | null
  } | null
  hasConflict: boolean
}

/** The parts held in several rooms, by the item the page shows each with, and the copies that join a part. */
export interface EventPartRooms {
  rooms: Record<number, PartRoomView[]>
  joined: number[]
}

/** A room's key in maps by room (share texts): its item and its room. */
export const roomKey = (room: { itemId: number; roomId: number | null }) => `${room.itemId}:${room.roomId ?? ''}`
