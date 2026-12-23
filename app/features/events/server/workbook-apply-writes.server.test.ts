import { describe, expect, it } from 'vitest'
import type { ProgrammeItem } from '~/features/workbook/server/workbook-programme.queries'
import { heldMembers } from './workbook-apply-writes.server'

// Who a removed part takes from: the item's speaker and reader and each room's, each member once per role.

function itemHolding(people: Partial<ProgrammeItem>): ProgrammeItem {
  return {
    id: 1,
    name: 'Imaginaire',
    order: 1,
    trackOrder: null,
    section: '',
    track: '',
    durationMin: null,
    topic: '',
    speakerLabel: null,
    readerLabel: null,
    allowExternalSpeaker: false,
    presetId: null,
    presetIsSystem: false,
    templateItemId: null,
    presetKey: null,
    assigneeId: null,
    assistantId: null,
    externalSpeakerId: null,
    rooms: [],
    people: [],
    nameOf: new Map(),
    roomIds: [],
    ...people,
  }
}

describe('heldMembers', () => {
  it('names the speaker and the reader of the part, and nobody else', () => {
    expect(heldMembers(itemHolding({ assigneeId: 3, assistantId: 4, externalSpeakerId: 9 }))).toEqual([
      { role: 'speaker', previousMemberId: 3, newMemberId: null },
      { role: 'reader', previousMemberId: 4, newMemberId: null },
    ])
  })

  it('counts the people of each room once per role, the same person in two rooms once', () => {
    const item = itemHolding({
      assigneeId: 3,
      rooms: [
        { id: 1, roomId: 10, roomName: null, assigneeId: 3, assistantId: 5, externalSpeakerId: null },
        { id: 2, roomId: 11, roomName: 'Salle B', assigneeId: 6, assistantId: null, externalSpeakerId: null },
      ],
    })
    expect(heldMembers(item)).toEqual([
      { role: 'speaker', previousMemberId: 3, newMemberId: null },
      { role: 'reader', previousMemberId: 5, newMemberId: null },
      { role: 'speaker', previousMemberId: 6, newMemberId: null },
    ])
  })

  it('is empty for a part nobody holds', () => {
    expect(heldMembers(itemHolding({}))).toEqual([])
  })
})
