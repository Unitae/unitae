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
 * A meeting's rooms, last of the meetings (every part and programme is in, each part with its main or only row the
 * database gave it). A 2.24 archive carries them (`schedule-rooms.ndjson`, `programme-part-rooms.ndjson`): the main room
 * takes its name, the others come back in their order, and each part's rows come back with their people. An older
 * archive has none: its parts in several rooms are copies, restored as such.
 */
export async function importMeetingRooms(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  if (!carriesMeetingRooms(zip)) return

  for (const record of await readNdjsonFile<RoomRecord>(zip, 'schedule-rooms')) {
    const scheduleId = idMap.getOptional('schedules', record.scheduleId)
    if (scheduleId == null) continue
    const name = record.name == null ? null : sanitizeText(record.name).trim() || null
    if (record.key === 'main') {
      // The database gave the programme its main room: it takes the archived name.
      const main = await db.scheduleRoom.findFirst({
        where: { scheduleId, key: 'main', congregationId },
        select: { id: true },
      })
      if (main == null) continue
      if (name != null) {
        await db.scheduleRoom.update({ where: { id_congregationId: { id: main.id, congregationId } }, data: { name } })
      }
      idMap.set('schedule-rooms', record.id, main.id)
    } else if (name != null) {
      const room = await db.scheduleRoom.upsert({
        where: { scheduleId_name: { scheduleId, name } },
        create: { name, order: record.order, scheduleId, congregationId },
        update: {},
        select: { id: true },
      })
      idMap.set('schedule-rooms', record.id, room.id)
    }
  }

  let restored = 0
  for (const record of await readNdjsonFile<PartRoomRecord>(zip, 'programme-part-rooms')) {
    // A part comes in as its old row (EventPart), mirrored into an item: the item that row is.
    const legacyPartId = idMap.getOptional('programme-part-assignments', record.itemId)
    const roomId = idMap.getOptional('schedule-rooms', record.roomId)
    if (legacyPartId == null || roomId == null) continue
    const item = await db.item.findFirst({ where: { legacyPartId, congregationId }, select: { id: true } })
    if (item == null) continue
    const people = {
      assigneeId: idMap.getOptional('members', record.assigneeId),
      assistantId: idMap.getOptional('members', record.assistantId),
      externalSpeakerId: idMap.getOptional('external-speakers', record.externalSpeakerId),
      hasConflict: record.hasConflict,
    }
    await db.itemRoom.upsert({
      where: { itemId_roomId: { itemId: item.id, roomId } },
      create: { itemId: item.id, roomId, ...people, congregationId },
      update: people,
    })
    restored++
  }
  logger.info(`Restored ${restored} meeting part rooms`, { congregationId })
}
