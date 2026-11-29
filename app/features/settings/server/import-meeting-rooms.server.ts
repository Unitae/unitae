import type JsZip from 'jszip'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-meeting-rooms')

interface RoomRecord {
  id: number
  name: string | null
  key: string | null
  order: number
  scheduleId: number
}

interface PartRoomRecord {
  itemId: number
  roomId: number
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  hasConflict: boolean
}

/** Whether the archive carries its meetings' rooms (2.24): its parts' other rooms then come from them, not copies. */
export function carriesMeetingRooms(zip: JsZip): boolean {
  return zip.file('data/programme-part-rooms.ndjson') != null
}

/**
 * A meeting's rooms, last of the meetings (every part and programme is in, each part with the row the database gave
 * it). A 2.24 archive carries them (`schedule-rooms.ndjson`, `programme-part-rooms.ndjson`): the main room takes its
 * name, the others come back in their order, and each part's rows are the archive's, its people on them. An older
 * archive has none: its parts in several rooms are copies, which `merge_part_copies` makes one part held in their
 * rooms, the migration's rule, as it does a 2.24 archive's taken before that migration. Either way a part's people
 * end on its rows alone.
 */
export async function importMeetingRooms(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  if (carriesMeetingRooms(zip)) {
    await importRooms(zip, db, idMap, congregationId)
    const restored = await importRows(zip, db, idMap, congregationId)
    logger.info(`Restored ${restored} meeting part rooms`, { congregationId })
  }
  // Copies, from an archive older than 2.24 or one exported before the copies merge, made one part held in their rooms
  // (the migration's rule); a meeting already in rows has none.
  const [{ merged }] = await db.$queryRaw<[{ merged: number }]>`
    SELECT "merge_part_copies"(${congregationId}::int) AS merged`
  if (merged > 0) logger.info(`Merged ${merged} meeting part copies`, { congregationId })
  await clearPartPeopleOnItems(db, congregationId)
}

/**
 * A restored part came in through its old row, its people on its item, which the trigger put on its first row (parallel
 * rooms R5): its rows now hold them, and its item lets them go, as the rooms_contract migration did. A duty keeps its
 * own (it has no rows), and so does a part without one.
 */
async function clearPartPeopleOnItems(db: TransactionClient, congregationId: number) {
  await db.item.updateMany({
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
}

/** Each programme's rooms: its main room (the database gave it) named as archived, the others in their order. */
async function importRooms(zip: JsZip, db: TransactionClient, idMap: EntityIdMap, congregationId: number) {
  for (const record of await readNdjsonFile<RoomRecord>(zip, 'schedule-rooms')) {
    const scheduleId = idMap.getOptional('schedules', record.scheduleId)
    if (scheduleId == null) continue
    const name = record.name == null ? null : sanitizeText(record.name).trim() || null
    const roomId = record.key === 'main' ? await nameMainRoom(db, scheduleId, name, congregationId) : null
    if (roomId != null) idMap.set('schedule-rooms', record.id, roomId)
    if (record.key === 'main' || name == null) continue
    const room = await db.scheduleRoom.upsert({
      where: { scheduleId_name: { scheduleId, name } },
      create: { name, order: record.order, scheduleId, congregationId },
      update: {},
      select: { id: true },
    })
    idMap.set('schedule-rooms', record.id, room.id)
  }
}

async function nameMainRoom(db: TransactionClient, scheduleId: number, name: string | null, congregationId: number) {
  const main = await db.scheduleRoom.findFirst({
    where: { scheduleId, key: 'main', congregationId },
    select: { id: true },
  })
  if (main != null && name != null) {
    await db.scheduleRoom.update({ where: { id_congregationId: { id: main.id, congregationId } }, data: { name } })
  }
  return main?.id ?? null
}

/**
 * Each part's rows, exactly the archive's: the row the database gave a restored part goes when the archive does not
 * hold it (a copy an older restore placed in another room, #700's review), and the archive's rows come with their
 * people. Answers how many rows were restored.
 */
async function importRows(zip: JsZip, db: TransactionClient, idMap: EntityIdMap, congregationId: number) {
  const byItem = new Map<number, (PartRoomRecord & { roomId: number })[]>()
  for (const record of await readNdjsonFile<PartRoomRecord>(zip, 'programme-part-rooms')) {
    // A part comes in as its old row (EventPart), mirrored into an item: the item that row is.
    const legacyPartId = idMap.getOptional('programme-part-assignments', record.itemId)
    const roomId = idMap.getOptional('schedule-rooms', record.roomId)
    if (legacyPartId == null || roomId == null) continue
    const item = await db.item.findFirst({ where: { legacyPartId, congregationId }, select: { id: true } })
    if (item == null) continue
    byItem.set(item.id, [...(byItem.get(item.id) ?? []), { ...record, roomId }])
  }
  let restored = 0
  for (const [itemId, rows] of byItem) {
    await db.itemRoom.deleteMany({ where: { itemId, roomId: { notIn: rows.map(row => row.roomId) }, congregationId } })
    for (const row of rows) {
      const people = {
        assigneeId: idMap.getOptional('members', row.assigneeId),
        assistantId: idMap.getOptional('members', row.assistantId),
        externalSpeakerId: idMap.getOptional('external-speakers', row.externalSpeakerId),
        hasConflict: row.hasConflict,
      }
      await db.itemRoom.upsert({
        where: { itemId_roomId: { itemId, roomId: row.roomId } },
        create: { itemId, roomId: row.roomId, ...people, congregationId },
        update: people,
      })
      restored++
    }
  }
  return restored
}
