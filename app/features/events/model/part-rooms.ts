import { roomLabel } from '~/features/events/model/part-places'

// Parallel rooms (docs/product/events.md#rooms), the one reading of a programme's parts in
// their rooms, whatever the shape the writers left. Today a part held in several rooms is a copy per room (same
// schedule, section, order and name), each copy with its one room row; from the rooms change it is one item with a row per room.
// Both read as one part with a line per room, and so does a part for everyone (its one row, in the main room).

/** A room row of a meeting part, as the readers include it (`ITEM_ROOMS`). */
export interface ItemRoomRow {
  id: number
  roomId: number
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  hasConflict: boolean
  room: { name: string | null; key: string | null; order: number }
}

/** A meeting part as read with its rooms; the item's own columns stand in until its rows are read. */
export interface ItemWithRooms {
  id: number
  scheduleId: number | null
  section: string
  order: number
  name: string
  track: string
  trackOrder: number | null
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  hasConflict: boolean
  rooms?: ItemRoomRow[]
}

/** One room of a part: where, who, and the item it is written on. */
export interface RoomLine {
  /** Its name as the page writes it: an unnamed main room is « Salle principale », in the reader's language. */
  room: string
  roomId: number | null
  /** Its place among the schedule's rooms, the main room 0. */
  roomOrder: number
  isMain: boolean
  /** The item this room's people are written on: one per copy today, the same for every room from . */
  itemId: number
  /** The room row's id, when read. */
  rowId: number | null
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  hasConflict: boolean
}

/** A part as every reader shows it: the part (the main room's item), its items, and a line per room in order. */
export interface PartInRooms<T extends ItemWithRooms> {
  part: T
  items: T[]
  rooms: RoomLine[]
  /** Held in several rooms at the same time. */
  parallel: boolean
}

const label = (room: { name: string | null; key: string | null }) =>
  roomLabel({ name: room.name, isMain: room.key === 'main' })

/** An item's rooms: its rows when read, else what the item itself carries (its track, or the main room). */
function roomsOf<T extends ItemWithRooms>(item: T): RoomLine[] {
  if (item.rooms != null && item.rooms.length > 0) {
    return item.rooms.map(row => ({
      room: label(row.room),
      roomId: row.roomId,
      roomOrder: row.room.order,
      isMain: row.room.key === 'main',
      itemId: item.id,
      rowId: row.id,
      assigneeId: row.assigneeId,
      assistantId: row.assistantId,
      externalSpeakerId: row.externalSpeakerId,
      hasConflict: row.hasConflict,
    }))
  }
  const main = item.track === '' || item.trackOrder === 1
  return [
    {
      room: item.track === '' ? roomLabel({ name: null, isMain: true }) : item.track,
      roomId: null,
      roomOrder: main ? 0 : (item.trackOrder ?? Number.MAX_SAFE_INTEGER),
      isMain: main,
      itemId: item.id,
      rowId: null,
      assigneeId: item.assigneeId,
      assistantId: item.assistantId,
      externalSpeakerId: item.externalSpeakerId,
      hasConflict: item.hasConflict,
    },
  ]
}

/** Copies of one part: same schedule, section, order and name, each in a room of its own (a track). */
const copyKey = (item: ItemWithRooms) =>
  item.track === '' ? null : JSON.stringify([item.scheduleId, item.section, item.order, item.name])

/**
 * A programme's parts in their rooms, in the order the items come: copies of a part join the first of them, wherever
 * they sit, and the rooms of a part follow the schedule's order of rooms (the main room first).
 */
export function partsInRooms<T extends ItemWithRooms>(items: readonly T[]): PartInRooms<T>[] {
  const parts: PartInRooms<T>[] = []
  const byCopy = new Map<string, PartInRooms<T>>()
  for (const item of items) {
    const key = copyKey(item)
    const joined = key == null ? undefined : byCopy.get(key)
    const rooms = roomsOf(item)
    if (joined != null) {
      joined.items.push(item)
      joined.rooms.push(...rooms)
      continue
    }
    const part: PartInRooms<T> = { part: item, items: [item], rooms, parallel: false }
    parts.push(part)
    if (key != null) byCopy.set(key, part)
  }
  for (const part of parts) {
    part.rooms.sort((a, b) => a.roomOrder - b.roomOrder || a.itemId - b.itemId)
    part.parallel = part.rooms.length > 1
    // The part reads as its main room's copy when it has one.
    const mainItem = part.rooms.find(room => room.isMain)?.itemId
    part.part = part.items.find(each => each.id === mainItem) ?? (part.items[0] as T)
  }
  return parts
}

/** The people a room row may be read with, as the item is: what a copy-shaped line carries for its room. */
interface RowPeople {
  assignee?: unknown
  assistant?: unknown
  externalSpeaker?: unknown
}

// The people records, and the columns a row stands in for (a reader selecting them on the item must on its rows too).
const PEOPLE = [
  'assignee',
  'assistant',
  'externalSpeaker',
  'assigneeId',
  'assistantId',
  'externalSpeakerId',
  'hasConflict',
] as const

/**
 * A reader that read the item's people (records, ids or conflict) must read its rows' too, or a room would show none
 * or the item's, silently: refused rather than drawn wrong.
 */
function assertRowPeople(item: RowPeople, row: RowPeople) {
  for (const key of PEOPLE) {
    if (key in item && !(key in row)) {
      throw new Error(`A part's ${key} was read without its rooms' (select it on its rows too)`)
    }
  }
}

/** The item with its row's people and conflict in the place of its own: only the fields the reader read. */
function withRowPeople<T extends RowPeople>(item: T, row: ItemRoomRow): T {
  const people = row as ItemRoomRow & RowPeople
  assertRowPeople(item, people)
  return {
    ...item,
    ...('assigneeId' in item && { assigneeId: row.assigneeId }),
    ...('assistantId' in item && { assistantId: row.assistantId }),
    ...('externalSpeakerId' in item && { externalSpeakerId: row.externalSpeakerId }),
    ...('hasConflict' in item && { hasConflict: row.hasConflict }),
    ...('assignee' in people && { assignee: people.assignee }),
    ...('assistant' in people && { assistant: people.assistant }),
    ...('externalSpeaker' in people && { externalSpeaker: people.externalSpeaker }),
  }
}

/**
 * A programme's items as copies, for a reader that draws them (the board and its PDF, which join copies sharing an
 * order): an item with one room keeps its place (a copy's track) and takes its row's people, which the writers write
 * alone (no dual-write); an item with a row per room (the one-item-per-room shape) becomes one copy per room, with that room's name,
 * place and people. A line other than the main room's takes its row's id, negated, so it never reads as an item's: such
 * a reader keys lines by id and acts on none.
 */
export function itemsPerRoom<T extends { id: number; rooms?: ItemRoomRow[] } & RowPeople>(items: readonly T[]): T[] {
  return items.flatMap(item => {
    const rows = item.rooms ?? []
    if (rows.length === 0) return [item]
    if (rows.length === 1) return [withRowPeople(item, rows[0])]
    return [...rows]
      .sort((a, b) => a.room.order - b.room.order || a.id - b.id)
      .map(row => {
        const isMain = row.room.key === 'main'
        return {
          ...withRowPeople(item, row),
          id: isMain ? item.id : -row.id,
          ...('track' in item && { track: label(row.room) }),
          ...('trackOrder' in item && { trackOrder: row.room.order + 1 }),
          rooms: [row],
        } as T
      })
  })
}

/**
 * A part as one of its people holds it: the item, with the room row that holds `who` (speaker or second speaker) in
 * the place of the item's own people and conflict, and without its rows. A copy reads as it is (its row is its
 * columns); an item with a row per room reads as its holder's room. An item none of whose rows holds `who` reads as is.
 */
export function heldBy<T extends { rooms?: ItemRoomRow[] } & RowPeople>(
  item: T,
  who: number | readonly number[],
): Omit<T, 'rooms'> {
  const people = typeof who === 'number' ? [who] : who
  const holds = (id: number | null) => id != null && people.includes(id)
  const row = item.rooms?.find(each => holds(each.assigneeId) || holds(each.assistantId)) as
    | (ItemRoomRow & RowPeople)
    | undefined
  const { rooms, ...rest } = item
  if (row == null) return rest
  assertRowPeople(item, row)
  // Each field is the item's own type: a row carries the same people, read the same way.
  return {
    ...rest,
    ...('assigneeId' in rest && { assigneeId: row.assigneeId }),
    ...('assistantId' in rest && { assistantId: row.assistantId }),
    ...('externalSpeakerId' in rest && { externalSpeakerId: row.externalSpeakerId }),
    ...('hasConflict' in rest && { hasConflict: row.hasConflict }),
    ...('assignee' in row && { assignee: row.assignee }),
    ...('assistant' in row && { assistant: row.assistant }),
    ...('externalSpeaker' in row && { externalSpeaker: row.externalSpeaker }),
  } as Omit<T, 'rooms'>
}

/** A room row as a one-line reader reads it: its people, its conflict, and which room (the main one by key). */
interface MainRoomRow {
  assigneeId?: number | null
  assistantId?: number | null
  externalSpeakerId?: number | null
  hasConflict?: boolean
  assignee?: unknown
  assistant?: unknown
  externalSpeaker?: unknown
  room?: { key: string | null }
}

/**
 * A part as its main room holds it, for a reader of one line per part (the meeting page's data, the archive, until the
 * page draws rooms): its one row's people and conflict (a copy, in whatever room), or its main room's row of several, in the
 * place of the item's, which the writers stop updating (no dual-write); its rows left out, the shape it always had.
 */
export function asItsMainRoom<T extends RowPeople & { rooms?: MainRoomRow[] }>(item: T): Omit<T, 'rooms'> {
  const { rooms, ...rest } = item
  if (rooms == null || rooms.length === 0) return rest
  const row = rooms.length === 1 ? rooms[0] : (rooms.find(each => each.room?.key === 'main') ?? rooms[0])
  assertRowPeople(item, row as RowPeople)
  return {
    ...rest,
    ...('assigneeId' in rest && { assigneeId: row.assigneeId ?? null }),
    ...('assistantId' in rest && { assistantId: row.assistantId ?? null }),
    ...('externalSpeakerId' in rest && { externalSpeakerId: row.externalSpeakerId ?? null }),
    ...('hasConflict' in rest && { hasConflict: row.hasConflict ?? false }),
    ...('assignee' in row && { assignee: row.assignee }),
    ...('assistant' in row && { assistant: row.assistant }),
    ...('externalSpeaker' in row && { externalSpeaker: row.externalSpeaker }),
  } as Omit<T, 'rooms'>
}

/**
 * The row of the room being assigned among a part's rows: that room, or (none named) its only room, else its main
 * room's. Undefined for a part read before rooms (no row): its own columns stand in.
 */
export function roomBeingAssigned<R extends { roomId: number; room: { key: string | null } }>(
  rows: readonly R[],
  roomId?: number | null,
): R | undefined {
  if (roomId != null) return rows.find(row => row.roomId === roomId)
  return rows.length === 1 ? rows[0] : (rows.find(row => row.room.key === 'main') ?? rows[0])
}

/** Whether two rooms are the same across meetings: the main room by key, another by its name (the main room by key, another by its name). */
export function isSameRoom(
  a: { key: string | null; name: string | null },
  b: { key: string | null; name: string | null },
): boolean {
  if (a.key === 'main' || b.key === 'main') return a.key === b.key
  return (a.name ?? '').trim().toLowerCase() === (b.name ?? '').trim().toLowerCase()
}

/** The people and conflict of one room row, as publishing reads them. */
interface AssignmentRow {
  assigneeId: number | null
  assistantId?: number | null
  hasConflict: boolean
  /** Its room, read for notices to name it. */
  room?: { name: string | null; key: string | null }
}

/** The room a notice names (decided 2026-11-28), read as its reader reads it: an unnamed main room in their language. */
export interface NoticeRoom {
  name: string | null
  isMain: boolean
}

/** A part as a notice names it: « Lecture — Salle B » with a room, else its name alone; rendered where it is read. */
export const noticePartName = (name: string, room?: NoticeRoom | null) => {
  // A room without a label (no name, not the main room) names no room, rather than a dangling dash.
  const label = room == null ? '' : roomLabel(room)
  return label === '' ? name : `${name} — ${label}`
}

/**
 * Who holds each room of each item and whether it is flagged, for publishing: a line per room row, its people and
 * conflict in the place of the item's, under the item's own id (release checks and notices act on items, never on a
 * room line); an item without rows (a service, an item written before rooms) is a line of its own.
 */
export function assignmentLines<T extends AssignmentRow & { rooms?: AssignmentRow[] }>(
  items: readonly T[],
): (Omit<T, 'rooms'> & { inRoom?: NoticeRoom })[] {
  return items.flatMap(({ rooms, ...item }) => {
    if (rooms == null || rooms.length === 0) return [item]
    // Its room on each line of a part held in several, when the rows were read with their room (notices name it).
    const named = (row: AssignmentRow) =>
      rooms.length > 1 && row.room != null ? { inRoom: { name: row.room.name, isMain: row.room.key === 'main' } } : {}
    return rooms.map(row => {
      // A second speaker read on the item must be on its rows too, or each reader's notice would go, silently.
      if ('assistantId' in item && !('assistantId' in row)) {
        throw new Error("A part's assistantId was read without its rooms' (select it on its rows too)")
      }
      return {
        ...item,
        assigneeId: row.assigneeId,
        ...('assistantId' in item && { assistantId: row.assistantId ?? null }),
        hasConflict: row.hasConflict,
        ...named(row),
      }
    })
  })
}
