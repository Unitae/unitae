import { normalize, type PartSlot } from '~/features/events/server/cadence-shared.server'

/** The slot being assigned: one of a part's two people, or a service. */
export type SlotTarget =
  | {
      kind: 'part'
      assignmentId: number
      partName: string
      partSection: string
      slot: PartSlot
      /** The room being assigned (parallel rooms); none, its only or main room. */
      roomId?: number | null
    }
  | { kind: 'service'; assignmentId: number; serviceName: string }

// A part's people are its rows' (parallel rooms the writers write them there alone): each room is a line, a part read before
// rooms (no row) is a line of its own.
export const ROOM_PEOPLE = {
  rooms: {
    select: {
      roomId: true,
      assigneeId: true,
      assistantId: true,
      externalSpeakerId: true,
      room: { select: { key: true } },
    },
  },
} as const

export interface RoomLine {
  roomId: number | null
  isMain: boolean
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
}

export type WithRooms = {
  assigneeId?: number | null
  assistantId?: number | null
  externalSpeakerId?: number | null
  rooms: {
    roomId: number
    assigneeId: number | null
    assistantId: number | null
    externalSpeakerId: number | null
    room: { key: string | null }
  }[]
}

export function linesOf(item: WithRooms): RoomLine[] {
  if (item.rooms.length === 0) {
    return [
      {
        roomId: null,
        isMain: true,
        assigneeId: item.assigneeId ?? null,
        assistantId: item.assistantId ?? null,
        externalSpeakerId: item.externalSpeakerId ?? null,
      },
    ]
  }
  return item.rooms.map(row => ({ ...row, room: undefined, isMain: row.room.key === 'main' }))
}

/** Whether a line is the room being assigned: that room, or (none named) the part's only or main room. */
export function isEdited(item: { id: number }, lines: RoomLine[], line: RoomLine, target: SlotTarget): boolean {
  if (target.kind !== 'part' || item.id !== target.assignmentId) return false
  if (target.roomId != null) return line.roomId === target.roomId
  return lines.length <= 1 || line.isMain
}

/** When each outside speaker last gave the part, in any room. */
export function lastGiven(
  past: (WithRooms & { name: string; section: string; event: { startDate: Date } })[],
  name: string,
  section: string,
): Record<number, string> {
  const lastAssignedAt: Record<number, string> = {}
  for (const row of past) {
    if (normalize(row.name) !== name || normalize(row.section) !== section) continue
    const iso = row.event.startDate.toISOString()
    for (const { externalSpeakerId } of linesOf(row)) {
      if (externalSpeakerId == null) continue
      const known = lastAssignedAt[externalSpeakerId]
      if (known == null || known < iso) lastAssignedAt[externalSpeakerId] = iso
    }
  }
  return lastAssignedAt
}

/** What else each outside speaker gives at the event, the room being assigned left out. */
export function speakersElsewhere(current: (WithRooms & { id: number; name: string })[], target: SlotTarget) {
  const elsewhere: Record<number, string[]> = {}
  for (const row of current) {
    const lines = linesOf(row)
    for (const line of lines) {
      if (line.externalSpeakerId == null || isEdited(row, lines, line, target)) continue
      elsewhere[line.externalSpeakerId] = [...(elsewhere[line.externalSpeakerId] ?? []), row.name]
    }
  }
  return elsewhere
}
