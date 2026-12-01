import type { TransactionClient } from '~/shared/infra/db.server'

// A part's rooms as its writers read them (parallel rooms R4): who holds each, and which is the main one.
export const PART_ROOMS = {
  rooms: {
    select: {
      id: true,
      roomId: true,
      assigneeId: true,
      assistantId: true,
      externalSpeakerId: true,
      room: { select: { key: true } },
    },
  },
} as const

export type RoomPeople = { assigneeId: number | null; assistantId: number | null; externalSpeakerId: number | null }

/** Whether someone being put on a room already holds another room of the part: nobody twice (user, 2026-11-28). */
export function inAnotherRoom(others: RoomPeople[], people: RoomPeople): boolean {
  const held = new Set(others.flatMap(row => [row.assigneeId, row.assistantId]).filter(id => id != null))
  const speakers = new Set(others.map(row => row.externalSpeakerId).filter(id => id != null))
  return (
    (people.assigneeId != null && held.has(people.assigneeId)) ||
    (people.assistantId != null && held.has(people.assistantId)) ||
    (people.externalSpeakerId != null && speakers.has(people.externalSpeakerId))
  )
}

/**
 * Writes who holds a part's room (parallel rooms R4, no dual-write): on its row, the item taking the part's own fields
 * and its updatedAt (the board and the calendar feed read it); on the item for a part read before rooms (no row).
 * Answers the part as it now reads, its room's people in the place of its own.
 */
export async function writeRoom(
  db: TransactionClient,
  itemId: number,
  congregationId: number,
  row: { id: number } | undefined,
  people: RoomPeople & { hasConflict: boolean },
  part: { topic?: string; durationMin?: number | null } = {},
) {
  const where = { id_congregationId: { id: itemId, congregationId } }
  if (row == null) return db.item.update({ where, data: { ...people, ...part } })
  await db.itemRoom.update({ where: { id_congregationId: { id: row.id, congregationId } }, data: people })
  const item = await db.item.update({ where, data: { ...part, updatedAt: new Date() } })
  return { ...item, ...people }
}

/**
 * Holds a new meeting part in its other rooms (parallel rooms R4: one item, a row per room), after the item is written:
 * its trigger gives the part its main room's row and removes any room no part is in, so each room is made with its row,
 * never before the item. A room keeps its template's place; one another part made already is found by its name. One
 * the item holds already is held once: two of the template's rooms can read alike in the writer's language (one named
 * like the unnamed main room from another language's editor), and the meeting is still written.
 */
export async function holdInRooms(
  db: TransactionClient,
  item: { id: number; scheduleId: number },
  rooms: { name: string; order: number }[],
  congregationId: number,
) {
  for (const { name, order } of rooms) {
    const room = await db.scheduleRoom.upsert({
      where: { scheduleId_name: { scheduleId: item.scheduleId, name } },
      create: { name, order, scheduleId: item.scheduleId, congregationId },
      update: {},
      select: { id: true },
    })
    await db.itemRoom.createMany({ data: [{ itemId: item.id, roomId: room.id, congregationId }], skipDuplicates: true })
  }
}

/**
 * Programme parts written through their old rows bring their people on their item, which the trigger put on their first
 * row, made with it (a restore, the demo seed): their rows now hold them, and their items let them go, as the
 * rooms_contract migration did (parallel rooms R5). A duty keeps its own (it has no rows), and so does a part without
 * one.
 */
export async function clearPartPeopleOnItems(db: TransactionClient, congregationId: number): Promise<number> {
  const { count } = await db.item.updateMany({
    where: {
      congregationId,
      schedule: { kind: 'programme' },
      rooms: { some: {} },
      OR: [
        { assigneeId: { not: null } },
        { assistantId: { not: null } },
        { externalSpeakerId: { not: null } },
        { hasConflict: true },
      ],
    },
    data: { assigneeId: null, assistantId: null, externalSpeakerId: null, hasConflict: false },
  })
  return count
}
