import { ScheduleKind } from '~/features/events'
import {
  listPartPresets,
  partRoomsOf,
  TEMPLATE_ITEM_SELECT,
  templatePartsOf,
  templateServicesOf,
} from '~/features/events/index.server'
import { listRoles } from '~/shared/domain/roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { distinct } from '~/shared/utils/distinct'

/**
 * A schedule template's items as « Modèles de planning » edits them: a programme template's parts, or a duties
 * template's services, with who may take each and what their forms offer. They are its own (every row the
 * template holds, whatever kind uses it). A programme template's rooms come with it, the main room first, and each part
 * with the rooms it is held in. Null when the template is not the congregation's.
 */
export async function getScheduleTemplateItems(
  db: TransactionClient,
  scheduleTemplateId: number,
  congregationId: number,
) {
  const template = await db.scheduleTemplate.findFirst({
    where: { id: scheduleTemplateId, congregationId },
    select: {
      kind: true,
    },
  })
  if (template == null) return null
  const own = { scheduleTemplateId, congregationId }
  // Its items, read as parts and duties (template-item-reads), each by its own id.
  // One query at a time: the transaction client runs one query at a time.
  const items = await db.templateItem.findMany({ where: own, select: TEMPLATE_ITEM_SELECT })
  const roles = await listRoles(db, congregationId)
  const presets = await listPartPresets(db, congregationId)
  const partRows = template.kind === ScheduleKind.Programme ? templatePartsOf(items) : []
  const serviceRows = template.kind === ScheduleKind.Duty ? templateServicesOf(items) : []
  const parts = partRows.map(part => ({
    ...part,
    allowedSpeakerRoleIds: part.allowedRoles.filter(role => role.asKind === 'speaker').map(role => role.roleId),
    allowedReaderRoleIds: part.allowedRoles.filter(role => role.asKind === 'reader').map(role => role.roleId),
  }))
  const services = serviceRows.map(service => ({
    ...service,
    allowedRoleIds: service.allowedRoles.map(role => role.roleId),
  }))
  // One query at a time: the transaction client runs one query at a time.
  const [rooms, held] =
    template.kind === ScheduleKind.Programme
      ? [
          await db.scheduleTemplateRoom.findMany({
            where: { scheduleTemplateId, congregationId },
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            select: { id: true, name: true, key: true },
          }),
          await partRoomsOf(
            db,
            parts.map(part => part.id),
            congregationId,
          ),
        ]
      : [[], new Map<number, { roomId: number }[]>()]
  const heldRooms = [...held.values()].flat()
  const roomIdsOf = (itemId: number) => (held.get(itemId) ?? []).map(row => row.roomId)
  return {
    kind: template.kind,
    parts: parts.map(part => ({ ...part, roomIds: roomIdsOf(part.id) })),
    /** Its rooms, the main room first: its name null until someone names it (read « Salle principale »). */
    rooms: rooms.map(room => ({
      id: room.id,
      name: room.name,
      isMain: room.key === 'main',
      partCount: heldRooms.filter(row => row.roomId === room.id).length,
    })),
    services,
    roles: roles.map(({ id, key, name, isBuiltIn }) => ({ id, key, name, isBuiltIn })),
    presets,
    sectionSuggestions: distinct(parts.map(part => part.section)).filter(Boolean),
  }
}
