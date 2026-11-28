import { describe, expect, it } from 'vitest'
import type { PartRoomView } from '~/features/events/model/part-room-view'
import type { AssignedPart } from './EventAssignmentsPanel'
import { asOpenedIn, partInRoom, partStops, roomOf } from './part-room-target'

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
  order: 1,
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

// The ↑ ↓ walk stops on each room of a part held in several (user-visible as « n sur N »), its copies not stops of their own.
describe('partStops and roomOf', () => {
  const main = { ...salleB, room: 'Salle principale', roomId: 170, isMain: true, order: 0 }
  const rows = { rooms: { 10: [main, salleB] }, joined: [] }
  const copies = {
    rooms: {
      20: [
        { ...main, itemId: 20 },
        { ...salleB, itemId: 21 },
      ],
    },
    joined: [21],
  }

  it('stops on each room of a part with a row per room, and once on a part for everyone', () => {
    expect(partStops([{ id: 9 }, { id: 10 }, { id: 11 }], rows).map(s => [s.itemId, s.room?.roomId ?? null])).toEqual([
      [9, null],
      [10, 170],
      [10, 171],
      [11, null],
    ])
  })

  it('stops on each copy of a part once, through its rooms, the joined copy not again', () => {
    expect(partStops([{ id: 20 }, { id: 21 }], copies).map(s => s.itemId)).toEqual([20, 21])
  })

  it('finds the room an item and a room name, none without a room', () => {
    expect(roomOf(rows, 10, 171)?.room).toBe('Salle B')
    expect(roomOf(rows, 10, null)).toBeNull()
    expect(roomOf(rows, 10, 999)).toBeNull()
  })
})
