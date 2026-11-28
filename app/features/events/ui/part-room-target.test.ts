import { describe, expect, it } from 'vitest'
import type { PartRoomView } from '~/features/events/model/part-room-view'
import type { AssignedPart } from './EventAssignmentsPanel'
import { asOpenedIn, partInRoom } from './part-room-target'

// A part as one of its rooms holds it (parallel rooms R4): what the assignment editor shows and writes for that room.
const part = {
  id: 10,
  name: 'Lecture de la Bible',
  section: 'Joyaux',
  track: '',
  topic: '',
  durationMin: 4,
  assigneeId: 7,
  assistantId: null,
  allowExternalSpeaker: false,
  externalSpeakerId: null,
  speakerLabel: null,
  readerLabel: null,
  preset: null,
  trackOrder: null,
  assignee: { firstname: 'Paul', lastname: 'L' },
  assistant: null,
  externalSpeaker: null,
  hasConflict: false,
} as unknown as AssignedPart

const salleB: PartRoomView = {
  room: 'Salle B',
  roomId: 171,
  isMain: false,
  itemId: 10,
  assignee: { id: 8, firstname: 'Marc', lastname: 'D' },
  assistant: null,
  externalSpeaker: null,
  hasConflict: true,
}

describe('partInRoom', () => {
  it('gives the room’s item, room, name (as its place) and people', () => {
    expect(partInRoom(part, salleB)).toMatchObject({
      id: 10,
      roomId: 171,
      track: 'Salle B',
      assigneeId: 8,
      assignee: { firstname: 'Marc' },
      hasConflict: true,
      name: 'Lecture de la Bible',
    })
  })

  it('writes a copy read before rooms on its own item, with no room', () => {
    expect(partInRoom(part, { ...salleB, itemId: 11, roomId: null })).toMatchObject({ id: 11, roomId: null })
  })
})

describe('asOpenedIn', () => {
  it('reads the part in the room being assigned when that room is one of its own', () => {
    expect(asOpenedIn(part, salleB)?.assigneeId).toBe(8)
  })

  it('reads the part as it is with no room open, or another part’s room', () => {
    expect(asOpenedIn(part, null)).toBe(part)
    expect(asOpenedIn(part, { ...salleB, itemId: 99 })).toBe(part)
    expect(asOpenedIn(undefined, salleB)).toBeUndefined()
  })
})
