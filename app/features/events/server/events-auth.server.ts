import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import {
  type ItemKind,
  itemIdFromRequest,
  PART_ITEMS,
  SERVICE_ITEMS,
} from '~/features/events/server/item-projection.server'
import { canFillSchedule, responsibleKindIds } from '~/features/events/server/schedule-rights.server'
import { TEMPLATE_PART_ITEMS, TEMPLATE_SERVICE_ITEMS } from '~/features/events/server/template-item-reads.server'
import { type ItemOwner, ownerWhere } from '~/features/events/server/template-owner'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'

const logger = createLogger('events-auth')

/**
 * The kinds the caller may move an event to: all of them for a programme manager, otherwise the kinds whose own
 * responsible they are (D54, D69). Offering any other would let a responsible hand their event to kinds they cannot
 * change; « Changer le type » offers these (kindChangeOptions), never a system one.
 */
export async function listApplicableTemplates(
  db: TransactionClient,
  can: (role: Permission) => boolean,
  userId: number,
  congregationId: number,
): Promise<{ id: number; name: string }[]> {
  // Never a system template: the freeform one has no parts to bring.
  const notSystem = { key: { notIn: [...SYSTEM_TEMPLATE_KEYS] } }
  let where: { congregationId: number; key: typeof notSystem.key; id?: { in: number[] } } = {
    congregationId,
    ...notSystem,
  }
  if (!can(Permission.CanManagePrograms)) {
    // The kinds whose own responsible they are (D54).
    const ids = await responsibleKindIds(db, userId, congregationId)
    if (ids.length === 0) return []
    where = { ...where, id: { in: ids } }
  }
  return db.eventTemplate.findMany({ where, select: { id: true, name: true }, orderBy: { name: 'asc' } })
}

/**
 * Whether an assignment row actually belongs to the event the caller was authorised on.
 *
 * The route's rule (canFillSchedule, canChangeEvent…) answers "may you act on THIS event", keyed off the event id in
 * the URL, while the writers look their item up by (id, congregationId) and kind, never by event. Nothing pairs the
 * two, so without this check a caller authorised on one event can post an assignment id belonging to another event in
 * the same congregation and the write goes through — which defeats per-schedule responsibility.
 *
 * Checked in the routes rather than inside the writers: the event id is a property of the
 * request, not of the assignment, and threading it through four writers with ~30 call sites
 * each would say the same thing far less clearly.
 */
export async function assignmentBelongsToEvent(
  db: TransactionClient,
  kind: ItemKind,
  assignmentId: number,
  eventId: number,
  congregationId: number,
): Promise<boolean> {
  // A malformed `id` query param arrives as NaN; Prisma would reject it as an
  // Int at the driver, so it is refused here as the bad request it is.
  if (!Number.isInteger(assignmentId)) return false

  // The item of the kind asked: a duty's id asked as a part is not one.
  const row = await db.item.findFirst({
    where: { id: assignmentId, eventId, congregationId, ...(kind === 'service' ? SERVICE_ITEMS : PART_ITEMS) },
    select: { id: true },
  })

  if (row == null) {
    logger.warn('assignmentBelongsToEvent: assignment does not belong to the authorised event', {
      kind,
      assignmentId,
      eventId,
      congregationId,
    })
  }
  return row != null
}

/**
 * The item a request names, when it is an item of that kind on the event the caller was authorised on; null otherwise
 * (plan T12, 5i-b). Reading the id and checking it are one call, so no route can take the first without the second:
 * an id under the new name is the item's, unchecked until here; one under the old name is the old row's, translated.
 */
export async function resolveEventItem(
  db: TransactionClient,
  posted: { itemId: string | null; legacyId: string | null },
  kind: ItemKind,
  eventId: number,
  congregationId: number,
): Promise<number | null> {
  const id = await itemIdFromRequest(db, posted, kind, congregationId)
  if (id == null) return null
  return (await assignmentBelongsToEvent(db, kind, id, eventId, congregationId)) ? id : null
}

/** The kind of a template item the editor and the writers name: a part of a programme, or a duty of a duties template. */
export type TemplateItemKindName = 'part' | 'service'

/** The template item a request names, of the kind and owner it was checked against (plan 9c, round 3). */
export interface TemplateItemOf {
  id: number
}

const TEMPLATE_KIND_ITEMS = { part: TEMPLATE_PART_ITEMS, service: TEMPLATE_SERVICE_ITEMS } as const

/**
 * A posted id as the request sent it (plan 9c, round 4): null when the field is absent or empty, else the number. A
 * non-positive number is kept, not read as absent: templateOfItem refuses it, so the caller refuses the request before
 * any write (a `numberOrNull` that maps it to null would let a create through).
 */
export function postedIdOf(value: FormDataEntryValue | null | undefined): number | null {
  if (value == null || value === '') return null
  return Number(value)
}

/**
 * The template item a template editor's request names, of the kind, within the owner's items (plan 9c, round 4). The
 * item's own id (`templateItemId`) wins, and is what the forms post; without it, an old row's id (`legacyId`) is
 * translated through the legacy key the item mirrors, the previous image's only path. A non-positive or malformed id
 * is refused (null), never read as a lookup that could match another row. Null for none, for an id that is not the
 * owner's, or for an item of another kind. The one call that reads and checks, so no route takes the first without
 * the second.
 */
export async function templateOfItem(
  db: TransactionClient,
  posted: { templateItemId?: number | null; legacyId?: number | null },
  kind: TemplateItemKindName,
  owner: ItemOwner,
  congregationId: number,
): Promise<TemplateItemOf | null> {
  const useItem = posted.templateItemId != null
  const key = useItem ? posted.templateItemId : posted.legacyId
  if (key == null || !Number.isInteger(key) || key <= 0) {
    logger.warn('templateOfItem: an id that is not a positive whole number', { kind, owner, congregationId })
    return null
  }
  const named = useItem ? { id: key } : kind === 'service' ? { legacyServiceId: key } : { legacyPartId: key }
  const row = await db.templateItem.findFirst({
    where: { ...named, AND: [TEMPLATE_KIND_ITEMS[kind]], ...ownerWhere(owner), congregationId },
    select: { id: true },
  })
  if (row == null) {
    logger.warn('templateOfItem: item not the authorised template’s', { kind, owner, congregationId })
    return null
  }
  return { id: row.id }
}

/**
 * Whether a template's part or service (by its item's id) really belongs to the template the caller was authorised on —
 * the template editor's counterpart of assignmentBelongsToEvent. A template's responsible may edit it, while the writers
 * find a part or a service by (id, congregationId) alone.
 */
export async function templateItemBelongsToTemplate(
  db: TransactionClient,
  kind: TemplateItemKindName,
  itemId: number,
  owner: ItemOwner,
  congregationId: number,
): Promise<boolean> {
  return (await templateOfItem(db, { templateItemId: itemId }, kind, owner, congregationId)) != null
}

/**
 * Whether the caller may read the facts shown while assigning a slot — absences, rotation, other duties at the
 * event. They serve whoever may fill that slot's schedule, so this follows the fill routes (canFillSchedule), and a
 * posted slot must belong to the event.
 */
export async function mayReadSlotFacts(
  db: TransactionClient,
  can: (role: Permission) => boolean,
  userId: number,
  event: { id: number; templateId: number | null },
  congregationId: number,
  slot: { kind: 'part' | 'service'; assignmentId: number | null },
): Promise<boolean> {
  // A service's own schedule (a meeting may hold several duties schedules, each with its responsible).
  const scheduleId =
    slot.kind === 'service' && slot.assignmentId != null
      ? await scheduleOfItems(db, [slot.assignmentId], congregationId)
      : null
  if (!(await canFillSchedule(db, can, userId, event, slot.kind, congregationId, scheduleId))) return false
  if (slot.assignmentId == null) return true
  return assignmentBelongsToEvent(db, slot.kind, slot.assignmentId, event.id, congregationId)
}

export async function canManageAnyProgram(
  db: TransactionClient,
  can: (role: Permission) => boolean,
  userId: number,
  congregationId: number,
): Promise<boolean> {
  if (can(Permission.CanManagePrograms)) return true
  // A kind's own responsible (D54).
  return (await responsibleKindIds(db, userId, congregationId)).length > 0
}

/**
 * The one schedule these items are in, for a rights check naming it (a meeting may hold several duties schedules); null
 * when they are in several, in none, or are not the congregation's: the check then asks for every schedule of the kind.
 */
export async function scheduleOfItems(db: TransactionClient, itemIds: readonly number[], congregationId: number) {
  if (itemIds.length === 0) return null
  const rows = await db.item.findMany({
    where: { id: { in: [...itemIds] }, congregationId },
    select: { scheduleId: true },
  })
  const ids = new Set(rows.map(row => row.scheduleId))
  return rows.length === itemIds.length && ids.size === 1 ? ([...ids][0] ?? null) : null
}
