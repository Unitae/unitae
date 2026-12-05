import { roomLabel } from '~/features/events/model/part-places'
import { TEMPLATE_PART_ITEMS } from '~/features/events/server/template-item-reads.server'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// A programme template's rooms (parallel rooms, docs/product/events.md#rooms): places where parts happen at
// the same time, declared once in the template. The main room (`key: 'main'`) comes with the template and stays; a
// part is held in the main room alone (for the whole congregation), or in several rooms, the main room among them.

/** What adding a room did: added, or why not. */
export type RoomAdd = { outcome: 'added'; id: number } | { outcome: 'blank' | 'long' | 'taken' | 'gone' }

/** As long as a section's name may be. */
const MAX_ROOM_NAME = 80

/** A room as the page reads it: an unnamed main room is « Salle principale », in the reader's language. */
const labelOf = (room: { name: string | null; key: string | null }) =>
  roomLabel({ name: room.name, isMain: room.key === 'main' })

/**
 * Whether another of the template's rooms reads `name`: a room carrying it, or the unnamed main room, which reads
 * « Salle principale » (two rooms reading alike would write meetings' copies under one name).
 */
async function nameTaken(
  db: TransactionClient,
  scheduleTemplateId: number,
  congregationId: number,
  name: string,
  roomId: number | null,
) {
  const others = await db.scheduleTemplateRoom.findMany({
    where: { scheduleTemplateId, congregationId, ...(roomId != null && { NOT: { id: roomId } }) },
    select: { name: true, key: true },
  })
  return others.some(room => labelOf(room) === name)
}

/** Adds a room to a template by its name, last in order; never a blank name or one the template already uses. */
export async function addTemplateRoom(
  db: TransactionClient,
  scheduleTemplateId: number,
  name: string,
  congregationId: number,
  actorId: number,
): Promise<RoomAdd> {
  const clean = sanitizeText(name).trim()
  if (clean === '') return { outcome: 'blank' }
  if (clean.length > MAX_ROOM_NAME) return { outcome: 'long' }
  const template = await db.scheduleTemplate.findFirst({
    where: { id: scheduleTemplateId, congregationId, kind: 'programme' },
    select: { id: true },
  })
  if (template == null) return { outcome: 'gone' }
  if (await nameTaken(db, scheduleTemplateId, congregationId, clean, null)) return { outcome: 'taken' }
  const { _max } = await db.scheduleTemplateRoom.aggregate({ where: { scheduleTemplateId }, _max: { order: true } })
  const room = await db.scheduleTemplateRoom.create({
    data: { name: clean, order: (_max.order ?? 0) + 1, scheduleTemplateId, congregationId },
  })
  await record(db, scheduleTemplateId, congregationId, actorId, { room: { added: clean } })
  return { outcome: 'added', id: room.id }
}

/** Renames one of a template's rooms, the main room included; never to a blank name or one another room carries. */
export async function renameTemplateRoom(
  db: TransactionClient,
  scheduleTemplateId: number,
  roomId: number,
  name: string,
  congregationId: number,
  actorId: number,
): Promise<'renamed' | 'unchanged' | 'blank' | 'long' | 'taken' | 'gone'> {
  const clean = sanitizeText(name).trim()
  if (clean === '') return 'blank'
  if (clean.length > MAX_ROOM_NAME) return 'long'
  const room = await db.scheduleTemplateRoom.findFirst({ where: { id: roomId, scheduleTemplateId, congregationId } })
  if (room == null) return 'gone'
  if (room.name === clean) return 'unchanged'
  if (await nameTaken(db, scheduleTemplateId, congregationId, clean, roomId)) return 'taken'
  await db.scheduleTemplateRoom.update({
    where: { id_congregationId: { id: roomId, congregationId } },
    data: { name: clean },
  })
  await record(db, scheduleTemplateId, congregationId, actorId, { room: { from: room.name, to: clean } })
  return 'renamed'
}

/**
 * Deletes one of a template's rooms: its parts stay in their other rooms (the main room at least). Never the main room.
 * Meetings already created keep theirs.
 */
export async function deleteTemplateRoom(
  db: TransactionClient,
  scheduleTemplateId: number,
  roomId: number,
  congregationId: number,
  actorId: number,
): Promise<'deleted' | 'main' | 'gone'> {
  const room = await db.scheduleTemplateRoom.findFirst({ where: { id: roomId, scheduleTemplateId, congregationId } })
  if (room == null) return 'gone'
  if (room.key === 'main') return 'main'
  await db.scheduleTemplateRoom.delete({ where: { id_congregationId: { id: roomId, congregationId } } })
  // The others close up behind it: 0 for the main room, then 1, 2…
  const left = await db.scheduleTemplateRoom.findMany({
    // Every room but the main one: `NOT key = 'main'` would leave out the rooms whose key is null.
    where: { scheduleTemplateId, OR: [{ key: null }, { key: { not: 'main' } }] },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true, order: true },
  })
  for (const [index, each] of left.entries()) {
    if (each.order !== index + 1) {
      await db.scheduleTemplateRoom.update({
        where: { id_congregationId: { id: each.id, congregationId } },
        data: { order: index + 1 },
      })
    }
  }
  await record(db, scheduleTemplateId, congregationId, actorId, { room: { deleted: room.name } })
  return 'deleted'
}

/**
 * Puts a template's rooms other than the main one in the order given, after it (1, 2…): new meetings write their copies
 * in that order. `roomIds` must be exactly those rooms, or the list changed meanwhile (`stale`).
 */
export async function reorderTemplateRooms(
  db: TransactionClient,
  scheduleTemplateId: number,
  roomIds: readonly number[],
  congregationId: number,
  actorId: number,
): Promise<'reordered' | 'stale'> {
  const others = await db.scheduleTemplateRoom.findMany({
    where: { scheduleTemplateId, congregationId, OR: [{ key: null }, { key: { not: 'main' } }] },
    select: { id: true, name: true, key: true, order: true },
  })
  const byId = new Map(others.map(room => [room.id, room]))
  if (
    roomIds.length !== others.length ||
    new Set(roomIds).size !== roomIds.length ||
    roomIds.some(id => !byId.has(id))
  ) {
    return 'stale'
  }
  const moved = roomIds.filter((id, index) => byId.get(id)?.order !== index + 1)
  if (moved.length === 0) return 'reordered'
  for (const [index, id] of roomIds.entries()) {
    if (moved.includes(id)) {
      await db.scheduleTemplateRoom.update({
        where: { id_congregationId: { id, congregationId } },
        data: { order: index + 1 },
      })
    }
  }
  const reordered = roomIds.map(id => labelOf(byId.get(id) ?? { name: null, key: null }))
  await record(db, scheduleTemplateId, congregationId, actorId, { rooms: { reordered } })
  return 'reordered'
}

/**
 * Holds a template part in its rooms, by its item's id: none or the main room alone is the whole congregation; any other
 * room brings the main room with it (decided 2026-11-25). Rooms must be the template's. Given who did it, a change is
 * audited on the schedule template, by the rooms' names. The item's rooms are its own twin rows (TemplateItemRoom).
 */
export async function setTemplatePartRooms(
  db: TransactionClient,
  scheduleTemplateId: number,
  templateItemId: number,
  roomIds: readonly number[],
  congregationId: number,
  actorId?: number,
): Promise<'saved' | 'unknown-room' | 'gone'> {
  const part = await db.templateItem.findFirst({
    where: { id: templateItemId, scheduleTemplateId, congregationId, AND: [TEMPLATE_PART_ITEMS] },
    select: { id: true },
  })
  if (part == null) return 'gone'
  const rooms = await db.scheduleTemplateRoom.findMany({
    where: { scheduleTemplateId, congregationId },
    select: { id: true, key: true, name: true },
  })
  const own = new Set(rooms.map(room => room.id))
  const wanted = [...new Set(roomIds)]
  if (wanted.some(id => !own.has(id))) return 'unknown-room'
  const main = rooms.find(room => room.key === 'main')
  if (main == null) return 'gone'
  const held = new Set([main.id, ...wanted])
  const before = (
    await db.templateItemRoom.findMany({ where: { templateItemId, congregationId }, select: { roomId: true } })
  ).map(row => row.roomId)
  await db.templateItemRoom.deleteMany({ where: { templateItemId, NOT: { roomId: { in: [...held] } } } })
  await db.templateItemRoom.createMany({
    data: [...held].map(roomId => ({ templateItemId, roomId, congregationId })),
    skipDuplicates: true,
  })
  const names = (ids: number[]) => rooms.filter(room => ids.includes(room.id)).map(labelOf)
  const added = names([...held].filter(id => !before.includes(id)))
  const removed = names(before.filter(id => !held.has(id)))
  if (actorId != null && (added.length > 0 || removed.length > 0)) {
    await record(db, scheduleTemplateId, congregationId, actorId, {
      partRooms: { part: templateItemId, added, removed },
    })
  }
  return 'saved'
}

function record(
  db: TransactionClient,
  scheduleTemplateId: number,
  congregationId: number,
  actorId: number,
  metadata: Record<string, unknown>,
) {
  return auditInTransaction(db, {
    action: AuditAction.ScheduleTemplateUpdated,
    congregationId,
    actorId,
    entityType: 'ScheduleTemplate',
    entityId: scheduleTemplateId,
    metadata,
  })
}
