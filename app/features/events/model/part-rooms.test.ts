import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import {
  asItsMainRoom,
  assignmentLines,
  heldBy,
  type ItemWithRooms,
  itemsPerRoom,
  noticePartName,
  partsInRooms,
} from './part-rooms'

// The one reading of a programme's parts in their rooms: today's copies (a part in two rooms is two items, each in
// its room) and R4's shape (one item, a row per room) read the same.

const WITHOUT_ROOMS_RE = /without its rooms/

const room = (id: number, name: string | null, order: number) => ({ id, name, key: order === 0 ? 'main' : null, order })
const MAIN = room(1, null, 0)
const SALLE_B = room(2, 'Salle B', 1)
const SALLE_C = room(3, 'Salle C', 2)

type Item = ItemWithRooms & { name: string }

let nextRow = 100
const item = (
  id: number,
  fields: Omit<Partial<Item>, 'rooms'> & { rooms?: { room: ReturnType<typeof room>; assigneeId?: number | null }[] },
): Item => ({
  id,
  name: fields.name ?? `Part ${id}`,
  scheduleId: fields.scheduleId ?? 10,
  section: fields.section ?? 'Ministère',
  order: fields.order ?? id,
  track: fields.track ?? '',
  trackOrder: fields.trackOrder ?? null,
  assigneeId: fields.assigneeId ?? null,
  assistantId: fields.assistantId ?? null,
  externalSpeakerId: fields.externalSpeakerId ?? null,
  hasConflict: fields.hasConflict ?? false,
  rooms: (fields.rooms ?? [{ room: MAIN }]).map(row => ({
    id: nextRow++,
    roomId: row.room.id,
    assigneeId: row.assigneeId ?? null,
    assistantId: null,
    externalSpeakerId: null,
    hasConflict: false,
    room: row.room,
  })),
})

/** What a reader sees: each part's name, then its rooms with their speaker. */
const read = (items: Item[]) =>
  partsInRooms(items).map(part => ({
    name: part.part.name,
    parallel: part.parallel,
    rooms: part.rooms.map(each => `${each.room}:${each.assigneeId ?? '-'}`),
  }))

describe('partsInRooms', () => {
  it('reads a part for everyone as one part in the main room, with its speaker', () => {
    expect(read([item(1, { name: 'Discours', rooms: [{ room: MAIN, assigneeId: 7 }] })])).toEqual([
      { name: 'Discours', parallel: false, rooms: ['Salle principale:7'] },
    ])
  })

  it('reads today’s copies (an item per room, sharing section and order) as one part in its rooms', () => {
    const copies = [
      item(1, {
        name: 'Lecture',
        order: 5,
        track: 'Salle principale',
        trackOrder: 1,
        rooms: [{ room: MAIN, assigneeId: 7 }],
      }),
      item(2, {
        name: 'Lecture',
        order: 5,
        track: 'Salle B',
        trackOrder: 2,
        rooms: [{ room: SALLE_B, assigneeId: 8 }],
      }),
    ]
    expect(read(copies)).toEqual([{ name: 'Lecture', parallel: true, rooms: ['Salle principale:7', 'Salle B:8'] }])
  })

  it('reads one item with a row per room the same way', () => {
    const one = [
      item(1, {
        name: 'Lecture',
        order: 5,
        rooms: [
          { room: SALLE_B, assigneeId: 8 },
          { room: MAIN, assigneeId: 7 },
        ],
      }),
    ]
    expect(read(one)).toEqual([{ name: 'Lecture', parallel: true, rooms: ['Salle principale:7', 'Salle B:8'] }])
  })

  it('reads the part as its main room’s copy, even listed after another room’s', () => {
    const [part] = partsInRooms([
      item(2, { name: 'Lecture', order: 5, track: 'Salle B', rooms: [{ room: SALLE_B }] }),
      item(1, { name: 'Lecture', order: 5, track: 'Salle principale', rooms: [{ room: MAIN }] }),
    ])
    expect(part?.part.id).toBe(1)
    expect(part?.rooms.map(each => each.isMain)).toEqual([true, false])
  })

  it('takes a room’s second speaker, outside speaker and conflict from its row, not the item', () => {
    const copy = item(1, { name: 'Lecture', order: 5, rooms: [{ room: MAIN }] })
    copy.rooms = copy.rooms?.map(row => ({ ...row, assistantId: 11, externalSpeakerId: 12, hasConflict: true }))
    const [part] = partsInRooms([copy])
    expect(part?.rooms.map(each => [each.assistantId, each.externalSpeakerId, each.hasConflict])).toEqual([
      [11, 12, true],
    ])
  })

  it('keeps each room’s row: the item it comes from, its people and its conflict', () => {
    const [part] = partsInRooms([
      item(1, { name: 'Lecture', order: 5, track: 'Salle principale', rooms: [{ room: MAIN, assigneeId: 7 }] }),
      item(2, { name: 'Lecture', order: 5, track: 'Salle B', rooms: [{ room: SALLE_B, assigneeId: 8 }] }),
    ])
    expect(part?.rooms.map(each => ({ itemId: each.itemId, roomId: each.roomId, isMain: each.isMain }))).toEqual([
      { itemId: 1, roomId: 1, isMain: true },
      { itemId: 2, roomId: 2, isMain: false },
    ])
    expect(part?.items.map(each => each.id)).toEqual([1, 2])
    // The part itself is the main room's copy.
    expect(part?.part.id).toBe(1)
  })

  it('reads a part alone in a room other than the main one as that room, not in parallel', () => {
    expect(read([item(1, { name: 'Visite', track: 'Salle C', rooms: [{ room: SALLE_C, assigneeId: 9 }] })])).toEqual([
      { name: 'Visite', parallel: false, rooms: ['Salle C:9'] },
    ])
  })

  it('keeps the parts in their order, parts for everyone and in rooms mixed in a section', () => {
    const items = [
      item(1, { name: 'Ouverture', order: 1 }),
      item(2, { name: 'Lecture', order: 2, track: 'Salle principale', rooms: [{ room: MAIN }] }),
      item(3, { name: 'Lecture', order: 2, track: 'Salle B', rooms: [{ room: SALLE_B }] }),
      item(4, { name: 'Discours', order: 3 }),
      item(5, {
        name: 'Engage',
        order: 4,
        rooms: [{ room: MAIN }, { room: SALLE_B }, { room: SALLE_C }],
      }),
    ]
    expect(read(items).map(each => [each.name, each.rooms.length])).toEqual([
      ['Ouverture', 1],
      ['Lecture', 2],
      ['Discours', 1],
      ['Engage', 3],
    ])
  })

  it('never joins two parts for everyone, even sharing section, order and name', () => {
    const items = [item(1, { name: 'Cantique', order: 5 }), item(2, { name: 'Cantique', order: 5 })]
    expect(partsInRooms(items)).toHaveLength(2)
  })

  it('never joins items of two schedules, two sections, two names or two orders', () => {
    const items = [
      item(1, { name: 'Lecture', order: 5, track: 'Salle principale', rooms: [{ room: MAIN }] }),
      item(2, { name: 'Lecture', order: 5, scheduleId: 11, track: 'Salle B', rooms: [{ room: SALLE_B }] }),
      item(3, { name: 'Lecture', order: 5, section: 'Joyaux', track: 'Salle B', rooms: [{ room: SALLE_B }] }),
      item(4, { name: 'Autre', order: 5, track: 'Salle B', rooms: [{ room: SALLE_B }] }),
      item(5, { name: 'Lecture', order: 6, track: 'Salle B', rooms: [{ room: SALLE_B }] }),
    ]
    expect(partsInRooms(items)).toHaveLength(5)
  })

  it('reads bare copies from their tracks: room order 1 is the main room, first', () => {
    const bare = (id: number, track: string, trackOrder: number) => ({
      ...item(id, { name: 'Lecture', order: 5, track, trackOrder, assigneeId: id }),
      rooms: undefined,
    })
    const [part] = partsInRooms([bare(2, 'Salle B', 2), bare(1, 'Salle principale', 1)])
    expect(part?.rooms.map(each => [each.room, each.isMain, each.roomOrder])).toEqual([
      ['Salle principale', true, 0],
      ['Salle B', false, 2],
    ])
    expect(part?.part.id).toBe(1)
  })

  it('reads an item without its rows (a reader not including them yet) from the item itself', () => {
    const bare = { ...item(1, { name: 'Lecture', track: 'Salle B', trackOrder: 2, assigneeId: 8 }), rooms: undefined }
    expect(read([bare])).toEqual([{ name: 'Lecture', parallel: false, rooms: ['Salle B:8'] }])
  })
})

describe('itemsPerRoom', () => {
  it('leaves an item with one room as it is, copies included', () => {
    const items = [
      item(1, { name: 'Discours', order: 1, assigneeId: 7, rooms: [{ room: MAIN, assigneeId: 7 }] }),
      item(2, { name: 'Lecture', order: 2, track: 'Salle B', trackOrder: 2, rooms: [{ room: SALLE_B }] }),
    ]
    expect(itemsPerRoom(items)).toEqual(items)
  })

  // R4 (no dual-write): the writers put a part's people on its rows only, so a part in one room reads its row's people,
  // its place staying the item's (a copy's track, read before R4's writers).
  it('reads a one-room item’s people from its row, its place from the item', () => {
    const one = item(3, {
      name: 'Discours',
      order: 1,
      track: 'Salle B',
      trackOrder: 2,
      assigneeId: 7,
      assistantId: 9,
      hasConflict: false,
      rooms: [{ room: SALLE_B, assigneeId: 8 }],
    })
    one.rooms = one.rooms?.map(row => ({ ...row, assistantId: null, hasConflict: true }))
    const [read] = itemsPerRoom([one])
    expect([read?.id, read?.track, read?.trackOrder]).toEqual([3, 'Salle B', 2])
    expect([read?.assigneeId, read?.assistantId, read?.hasConflict]).toEqual([8, null, true])
  })

  it('reads a one-room item’s people records from its row, when read with it', () => {
    const person = (id: number, firstname: string) => ({ id, firstname })
    const one = { ...item(3, { name: 'Discours', rooms: [{ room: MAIN }] }), assignee: person(7, 'Paul') }
    one.rooms = one.rooms?.map(row => ({ ...row, assignee: person(8, 'Jean') }))
    expect(itemsPerRoom([one])[0]?.assignee).toEqual(person(8, 'Jean'))
  })

  it('reads an item with a row per room as one copy per room, its room’s people and place on each', () => {
    const one = item(5, {
      name: 'Lecture',
      order: 2,
      assigneeId: 7,
      rooms: [
        { room: SALLE_B, assigneeId: 8 },
        { room: MAIN, assigneeId: 7 },
      ],
    })
    const [main, second] = itemsPerRoom([one])
    expect([main?.id, main?.track, main?.trackOrder, main?.assigneeId]).toEqual([5, 'Salle principale', 1, 7])
    // Another room's line keeps the part's place and name, under an id of its own (negative: never an item's).
    expect([second?.id, second?.track, second?.trackOrder, second?.assigneeId, second?.order, second?.name]).toEqual([
      -(one.rooms?.find(row => row.roomId === SALLE_B.id)?.id ?? 0),
      'Salle B',
      2,
      8,
      2,
      'Lecture',
    ])
  })

  it('carries each room’s people as read with the row (the three records), not the item’s', () => {
    const person = (id: number, firstname: string) => ({ id, firstname })
    const one = {
      ...item(5, { name: 'Lecture', rooms: [{ room: MAIN }, { room: SALLE_B }] }),
      assignee: person(7, 'Paul'),
      assistant: person(9, 'Luc'),
      externalSpeaker: person(11, 'Orateur A'),
    }
    one.rooms = one.rooms?.map(row => {
      const main = row.roomId === MAIN.id
      return {
        ...row,
        assignee: main ? person(7, 'Paul') : person(8, 'Jean'),
        assistant: main ? person(9, 'Luc') : person(10, 'Marc'),
        externalSpeaker: main ? person(11, 'Orateur A') : person(12, 'Orateur B'),
      }
    })
    expect(
      itemsPerRoom([one]).map(each => [
        each.assignee?.firstname,
        each.assistant?.firstname,
        each.externalSpeaker?.firstname,
      ]),
    ).toEqual([
      ['Paul', 'Luc', 'Orateur A'],
      ['Jean', 'Marc', 'Orateur B'],
    ])
  })

  it('gives an expanded line only the fields its item was read with', () => {
    const one = item(5, { name: 'Lecture', rooms: [{ room: MAIN }, { room: SALLE_B }] })
    const { track, trackOrder, assistantId, externalSpeakerId, hasConflict, ...narrow } = one
    const lines = itemsPerRoom([narrow])
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(['track', 'trackOrder', 'assistantId', 'hasConflict'].filter(key => key in line)).toEqual([])
    }
  })

  it('refuses rows read without the people the item was read with, rather than showing the main room’s in each', () => {
    const one = {
      ...item(5, { name: 'Lecture', rooms: [{ room: MAIN }, { room: SALLE_B }] }),
      assignee: { id: 7, firstname: 'Paul' },
    }
    expect(() => itemsPerRoom([one])).toThrow(WITHOUT_ROOMS_RE)
  })

  // A part in one room reads its row's people too (R4): a row read without the ids or the conflict the item was read
  // with would show every ordinary part unassigned, silently.
  it('refuses a one-room row read without the ids or the conflict the item was read with', () => {
    for (const key of ['assigneeId', 'assistantId', 'externalSpeakerId', 'hasConflict'] as const) {
      const one = item(3, { name: 'Discours', assigneeId: 7 })
      one.rooms = one.rooms?.map(row => {
        const { [key]: _, ...rest } = row
        return rest as typeof row
      })
      expect(() => itemsPerRoom([one]), key).toThrow(WITHOUT_ROOMS_RE)
    }
  })
})

describe('heldBy', () => {
  const twoRooms = () => {
    const one = {
      ...item(5, { name: 'Lecture', assigneeId: 7, rooms: [{ room: MAIN }, { room: SALLE_B }] }),
      assignee: { id: 7, firstname: 'Paul' },
      assistant: null as { id: number; firstname: string } | null,
    }
    one.rooms = one.rooms?.map(row => {
      const main = row.roomId === MAIN.id
      return {
        ...row,
        assigneeId: main ? 7 : 8,
        assistantId: main ? null : 9,
        hasConflict: !main,
        assignee: main ? { id: 7, firstname: 'Paul' } : { id: 8, firstname: 'Jean' },
        assistant: main ? null : { id: 9, firstname: 'Luc' },
      }
    })
    return one
  }

  it('reads a part as its holder’s room: his slot, his partner, his conflict, without the rows', () => {
    const asJean = heldBy(twoRooms(), 8)
    expect([asJean.assigneeId, asJean.assistantId, asJean.hasConflict, asJean.assistant?.firstname]).toEqual([
      8,
      9,
      true,
      'Luc',
    ])
    expect('rooms' in asJean).toBe(false)
    // The second speaker of that room finds it the same way.
    expect(heldBy(twoRooms(), [9]).assigneeId).toBe(8)
  })

  it('reads a copy as it is, and a part nobody named holds as the item', () => {
    const copy = item(1, { name: 'Discours', assigneeId: 7, rooms: [{ room: MAIN, assigneeId: 7 }] })
    const { rooms, ...asItself } = copy
    expect(heldBy(copy, 7)).toEqual(asItself)
    expect(heldBy(twoRooms(), 99).assigneeId).toBe(7)
  })

  it('refuses rows read without the people the item was read with', () => {
    const one = twoRooms()
    // As the item's people were read, but its rows' were not.
    one.rooms = one.rooms?.map(row => {
      const { assignee, assistant, ...bare } = row as typeof row & { assignee?: unknown; assistant?: unknown }
      return bare
    })
    expect(() => heldBy(one, 8)).toThrow(WITHOUT_ROOMS_RE)
  })
})

// What a reader of one line per part reads (R4, before the meeting page draws rooms): the part as its main room holds
// it, its rows left out, the shape it always had.
describe('asItsMainRoom', () => {
  const row = (key: string | null, assigneeId: number | null, hasConflict = false) => ({
    assigneeId,
    assistantId: null,
    externalSpeakerId: null,
    hasConflict,
    room: { key },
  })
  const part = (rooms?: ReturnType<typeof row>[]) => ({
    id: 4,
    name: 'Lecture',
    assigneeId: 7,
    assistantId: 9 as number | null,
    externalSpeakerId: null as number | null,
    hasConflict: false,
    rooms,
  })

  it('reads its one row, whatever the room (a copy in « Salle B »)', () => {
    expect(asItsMainRoom(part([row(null, 8, true)]))).toEqual({
      id: 4,
      name: 'Lecture',
      assigneeId: 8,
      assistantId: null,
      externalSpeakerId: null,
      hasConflict: true,
    })
  })

  it('reads the main room’s row of a part in several rooms', () => {
    expect(asItsMainRoom(part([row(null, 8), row('main', 6)])).assigneeId).toBe(6)
  })

  it('reads an item without rows as itself, without its rooms', () => {
    const { rooms: _, ...bare } = part()
    expect(asItsMainRoom(part())).toEqual(bare)
    expect(asItsMainRoom(part([]))).toEqual(bare)
  })

  it('carries the row’s people records when read with them', () => {
    const one = { ...part([row('main', 8)]), assignee: { id: 7 } }
    one.rooms = one.rooms?.map(each => ({ ...each, assignee: { id: 8 } }))
    expect(asItsMainRoom(one).assignee).toEqual({ id: 8 })
  })
})

// What publishing reads (R4): who holds each room of a part and whether it is flagged, under the item's own id (release
// notices and checks act on items), the item itself when it has no row.
describe('assignmentLines', () => {
  const part = (rooms?: { assigneeId: number | null; assistantId: number | null; hasConflict: boolean }[]) => ({
    id: 4,
    name: 'Lecture',
    assigneeId: 7,
    assistantId: null as number | null,
    hasConflict: false,
    rooms,
  })

  it('gives a line per room, each with its room’s people and conflict, under the item’s id', () => {
    const lines = assignmentLines([
      part([
        { assigneeId: 7, assistantId: null, hasConflict: false },
        { assigneeId: 8, assistantId: 9, hasConflict: true },
      ]),
    ])
    expect(lines).toEqual([
      { id: 4, name: 'Lecture', assigneeId: 7, assistantId: null, hasConflict: false },
      { id: 4, name: 'Lecture', assigneeId: 8, assistantId: 9, hasConflict: true },
    ])
  })

  // Notices name the room of a part held in several (R4, decided 2026-11-28): « Lecture — Salle B ».
  it('names each line’s room when its rooms were read and the part is held in several, never in one', () => {
    const inRooms = assignmentLines([
      part([
        { assigneeId: 7, assistantId: null, hasConflict: false, room: { name: 'Salle principale', key: 'main' } },
        { assigneeId: 8, assistantId: null, hasConflict: false, room: { name: 'Salle B', key: null } },
      ] as never),
    ])
    expect(inRooms.map(line => line.inRoom)).toEqual([
      { name: 'Salle principale', isMain: true },
      { name: 'Salle B', isMain: false },
    ])
    const oneRoom = assignmentLines([
      part([{ assigneeId: 7, assistantId: null, hasConflict: false, room: { name: 'Salle B', key: null } }] as never),
    ])
    expect(oneRoom[0]?.inRoom).toBeUndefined()
  })

  it('writes a part in its room as « part — room », an unnamed main room in the reader’s language, and a part without one as itself', () => {
    expect(noticePartName('Lecture', { name: 'Salle B', isMain: false })).toBe('Lecture — Salle B')
    expect(noticePartName('Lecture', { name: null, isMain: true })).toBe(
      `Lecture — ${m.settings_schedule_templates_main_hall()}`,
    )
    expect(noticePartName('Lecture', undefined)).toBe('Lecture')
    // A room without a label (no name, not the main room) adds no dangling dash.
    expect(noticePartName('Lecture', { name: null, isMain: false })).toBe('Lecture')
    expect(noticePartName('Lecture', { name: '', isMain: false })).toBe('Lecture')
  })

  // A second speaker read on the item but not on its rows would lose every reader's notice, silently.
  it('refuses rows read without the second speaker the item was read with', () => {
    const rows = [{ assigneeId: 7, hasConflict: false }] as never
    expect(() => assignmentLines([{ ...part(), rooms: rows }])).toThrow(WITHOUT_ROOMS_RE)
  })

  it('reads an item without rows (a service, an item written before rooms) as itself', () => {
    const { rooms: _, ...service } = part()
    expect(assignmentLines([part()])).toEqual([service])
    expect(assignmentLines([part([])])).toEqual([service])
  })
})
