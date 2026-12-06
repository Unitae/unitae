import { ScheduleKind } from '~/features/events'
import {
  listPartPresets,
  ownerWhere,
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
 * template's services, with who may take each and what their forms offer. They are its own (6a-1c-2), filed under the
 * first kind that uses it too when one does; a row of that kind not placed in a schedule template yet counts as its.
 * A programme template's rooms come with it, the main room first, and each part with the rooms it is held in. Null
 * when the template is not the congregation's.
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
      eventKinds: { select: { eventKindId: true }, orderBy: [{ order: 'asc' }, { id: 'asc' }], take: 1 },
    },
  })
  if (template == null) return null
  const kindId = template.eventKinds[0]?.eventKindId ?? null
  const own = { ...ownerWhere({ scheduleTemplateId, templateId: kindId }), congregationId }
  // Its items, read as the old parts and duties (template-item-reads): the page ids its forms key by, and each item's
  // own id as `templateItemId`, which the writers take.
  const [items, roles, presets] = await Promise.all([
    db.templateItem.findMany({ where: own, select: TEMPLATE_ITEM_SELECT }),
    listRoles(db, congregationId),
    listPartPresets(db, congregationId),
  ])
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
  const [rooms, held] =
    template.kind === ScheduleKind.Programme
      ? await Promise.all([
          db.scheduleTemplateRoom.findMany({
            where: { scheduleTemplateId, congregationId },
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            select: { id: true, name: true, key: true },
          }),
          partRoomsOf(
            db,
            parts.map(part => part.templateItemId),
            congregationId,
          ),
        ])
      : [[], new Map<number, { roomId: number }[]>()]
  const heldRooms = [...held.values()].flat()
  const roomIdsOf = (templateItemId: number) => (held.get(templateItemId) ?? []).map(row => row.roomId)
  return {
    kind: template.kind,
    kindId,
    parts: parts.map(part => ({ ...part, roomIds: roomIdsOf(part.templateItemId) })),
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
