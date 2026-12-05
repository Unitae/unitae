import type { DutyHolderKinds } from '~/features/events/model/duty-holder'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import {
  setTemplatePartAllowedRoles,
  setTemplateServicePartAllowedRoles,
} from '~/features/events/server/allowed-roles.server'
import { auditDutyRights, setTemplateDutyHolderKinds } from '~/features/events/server/duty-holder-kinds.server'
import {
  ensureKindScheduleTemplate,
  syncTemplateScheduleTemplates,
} from '~/features/events/server/schedule-templates.server'
import { dutiesWhere, type ItemOwner, ownerKind, partsWhere } from '~/features/events/server/template-owner'
import { setTemplatePartRooms } from '~/features/events/server/template-rooms.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { ConflictError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// A template's items: its parts and its services, with who may take each (plan 9c, round 3: written as template items
// directly, by their id). Written for a kind, or for a schedule template (« Modèles de planning »), which may be used by
// no kind (template-owner.ts). A new item of a kind is filed in the kind's first schedule template of its sort, made
// when missing by the one creator (ensureKindScheduleTemplate): no item is written without one.

export async function upsertTemplatePart(
  db: TransactionClient,
  owner: ItemOwner,
  partData: {
    /** The template item's id, for an existing part; undefined to make one. */
    id?: number
    name: string
    section: string
    track: string
    trackOrder?: number | null
    order: number
    durationMin: number | null
    allowExternalSpeaker: boolean
    speakerLabel?: string | null
    readerLabel?: string | null
    // The kind this part defaults to. Null where the template genuinely cannot
    // know — the ministry parts change kind weekly and are set per event.
    presetId?: number | null
    // Optional on purpose: undefined means the caller does not manage the
    // slot, [] means it does and the selection is empty.
    allowedSpeakerRoleIds?: number[]
    allowedReaderRoleIds?: number[]
    // The rooms it is held in, from « Où » (the main room always among them); undefined leaves its rooms as they are.
    roomIds?: readonly number[]
  },
  congregationId: number,
  actorId: number,
) {
  const baseData = {
    name: sanitizeText(partData.name),
    section: sanitizeText(partData.section),
    track: sanitizeText(partData.track),
    trackOrder: partData.trackOrder,
    order: partData.order,
    durationMin: partData.durationMin,
    allowExternalSpeaker: partData.allowExternalSpeaker,
    speakerLabel: partData.speakerLabel,
    readerLabel: partData.readerLabel,
    presetId: partData.presetId ?? null,
  }

  const part = partData.id
    ? await db.templateItem.update({
        where: { id_congregationId: { id: partData.id, congregationId } },
        data: baseData,
      })
    : await db.templateItem.create({
        data: {
          ...baseData,
          ...(await placeNewItem(db, owner, ScheduleKind.Programme, congregationId)),
          congregationId,
        },
      })
  await syncKind(db, owner, congregationId)
  if (partData.roomIds !== undefined) await holdInRooms(db, part.id, partData.roomIds, congregationId, actorId)

  const noChange = { added: [] as number[], removed: [] as number[] }
  const speakerDiff = partData.allowedSpeakerRoleIds
    ? await setTemplatePartAllowedRoles(db, part.id, 'speaker', partData.allowedSpeakerRoleIds, congregationId)
    : noChange
  const readerDiff = partData.allowedReaderRoleIds
    ? await setTemplatePartAllowedRoles(db, part.id, 'reader', partData.allowedReaderRoleIds, congregationId)
    : noChange

  if (
    speakerDiff.added.length > 0 ||
    speakerDiff.removed.length > 0 ||
    readerDiff.added.length > 0 ||
    readerDiff.removed.length > 0
  ) {
    audit({
      action: AuditAction.PartAllowedRolesChanged,
      congregationId,
      actorId,
      // The item's own id, under the old entity of its sort (the audit log keeps the old names, plan 9c).
      entityType: 'TemplatePart',
      entityId: part.id,
      metadata: { speaker: speakerDiff, reader: readerDiff },
    })
  }

  return part
}

export function deleteTemplatePart(db: TransactionClient, itemId: number, congregationId: number) {
  return db.templateItem.delete({
    where: {
      id_congregationId: { id: itemId, congregationId },
    },
  })
}

/** After the template's services: a new one goes last. */
async function nextTemplateServiceOrder(db: TransactionClient, owner: ItemOwner, congregationId: number) {
  const last = await db.templateItem.aggregate({
    where: { ...dutiesWhere(owner), congregationId },
    _max: { order: true },
  })
  return last._max.order == null ? 0 : last._max.order + 5
}

export async function upsertTemplateServicePart(
  db: TransactionClient,
  owner: ItemOwner,
  /** `id`: the duty's item; `holders`: whether it may go to a group or a text; left as it is without. */
  roleData: { id?: number; name: string; key: string; allowedRoleIds: number[]; holders?: DutyHolderKinds },
  congregationId: number,
  actorId: number,
) {
  const servicePart = roleData.id
    ? await db.templateItem.update({
        where: { id_congregationId: { id: roleData.id, congregationId } },
        data: { name: roleData.name, key: roleData.key },
      })
    : await db.templateItem.create({
        data: {
          name: roleData.name,
          key: roleData.key,
          order: await nextTemplateServiceOrder(db, owner, congregationId),
          ...(await placeNewItem(db, owner, ScheduleKind.Duty, congregationId)),
          congregationId,
        },
      })
  await syncKind(db, owner, congregationId)

  const diff = await setTemplateServicePartAllowedRoles(db, servicePart.id, roleData.allowedRoleIds, congregationId)
  const { holders } = roleData
  const heldBefore =
    holders == null ? null : await setTemplateDutyHolderKinds(db, servicePart.id, holders, congregationId)

  auditDutyRights(
    { roles: diff, before: heldBefore, after: holders },
    { entityType: 'TemplateServicePart', entityId: servicePart.id, congregationId, actorId },
  )

  return servicePart
}

export function deleteTemplateServicePart(db: TransactionClient, itemId: number, congregationId: number) {
  return db.templateItem.delete({
    where: {
      id_congregationId: { id: itemId, congregationId },
    },
  })
}

/**
 * Puts a template's parts in the given order. Writes nothing and answers false when an id is not a part of this
 * template: the caller was authorised on this template, not on whichever template a posted id belongs to.
 */
export async function reorderTemplateParts(
  db: TransactionClient,
  congregationId: number,
  owner: ItemOwner,
  orderedIds: number[],
): Promise<boolean> {
  await db.$executeRawUnsafe('SELECT pg_advisory_xact_lock($1, $2)', 1_000_005, congregationId)
  const owned = await db.templateItem.count({ where: { id: { in: orderedIds }, ...partsWhere(owner), congregationId } })
  if (owned !== orderedIds.length || new Set(orderedIds).size !== orderedIds.length) return false

  for (let i = 0; i < orderedIds.length; i++) {
    await db.templateItem.update({
      where: {
        id_congregationId: { id: orderedIds[i], congregationId },
      },
      data: { order: i * 5 },
    })
  }
  return true
}

/**
 * Where a new item of the owner is filed: a kind's, in its first schedule template of the sort (made when missing), the
 * kind's too; a schedule template's, in that template alone (ownerData). Throws for a kind that holds no schedule
 * template of its own (a built-in one): its items are refused by the caller already.
 */
async function placeNewItem(
  db: TransactionClient,
  owner: ItemOwner,
  sort: ScheduleKind,
  congregationId: number,
): Promise<{ templateId: number | null; scheduleTemplateId: number }> {
  if (typeof owner === 'number') {
    const scheduleTemplateId = await ensureKindScheduleTemplate(db, owner, congregationId, sort)
    if (scheduleTemplateId == null) throw new ConflictError('The type holds no schedule template for the item')
    return { templateId: owner, scheduleTemplateId }
  }
  return { templateId: null, scheduleTemplateId: owner.scheduleTemplateId }
}

/** Holds a part in its rooms, in the schedule template it sits in; its caller checked the rooms first. */
async function holdInRooms(
  db: TransactionClient,
  itemId: number,
  roomIds: readonly number[],
  congregationId: number,
  actorId: number,
) {
  const placed = await db.templateItem.findFirst({
    where: { id: itemId, congregationId },
    select: { scheduleTemplateId: true },
  })
  if (placed?.scheduleTemplateId == null) throw new ConflictError('The part is in no schedule template')
  const outcome = await setTemplatePartRooms(db, placed.scheduleTemplateId, itemId, roomIds, congregationId, actorId)
  if (outcome !== 'saved') throw new ConflictError(`The part's rooms were refused: ${outcome}`)
}

/** After a write, a kind's schedule templates follow its items; a schedule template no kind uses has none to follow. */
async function syncKind(db: TransactionClient, owner: ItemOwner, congregationId: number) {
  const kindId = ownerKind(owner)
  if (kindId != null) await syncTemplateScheduleTemplates(db, kindId, congregationId)
}
