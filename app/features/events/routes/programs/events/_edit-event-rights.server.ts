import { ScheduleKind } from '~/features/events/model/schedule.type'
import { canAddSchedule } from '~/features/events/server/schedule-add.server'
import { changeableScheduleIds } from '~/features/events/server/schedule-changes.server'
import { canFillSchedule } from '~/features/events/server/schedule-rights.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'
import { type IntentChecks, kindsFilledBy } from './_edit-event-intents.server'

// The editor's rights over the schedules its intents write (plan §10, D31, D38, D54): filling them and changing their
// structure, never the event's right (an intent writing no item asks for that one, in the route). A meeting may hold
// several duties schedules, and a service intent names the one it writes.

/**
 * Whether the caller may fill every schedule the intent writes (plan §10, D31): a service intent names its duties
 * schedule (a meeting may hold several), whose responsible alone is asked.
 */
export async function fillsWhatIntentWrites(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  asked: { userId: number; congregationId: number },
  event: { id: number; templateId: number | null },
  posted: { intent: FormDataEntryValue | null; formData: FormData },
  checks: IntentChecks,
): Promise<boolean> {
  const { userId, congregationId } = asked
  const named = await serviceScheduleNamed(db, posted.intent, posted.formData, checks, congregationId)
  for (const kind of kindsFilledBy(posted.intent)) {
    const scheduleId = kind === 'service' ? named : null
    if (!(await canFillSchedule(db, can, userId, event, kind, congregationId, scheduleId))) return false
  }
  return true
}

/**
 * Whether the caller may change the structure of every schedule the intent writes (D38, D54): adding, editing or
 * deleting a part or a service is « Gérer »'s or that schedule's template responsible's (canChangeSchedule), never the
 * event's right nor assigning alone. A service intent naming no schedule asks for every duties schedule of the event;
 * one naming a schedule that is not the meeting's is refused; one starting a schedule (none of its sort yet) asks what
 * « Ajouter un planning » asks.
 */
export async function changesWhatIntentWrites(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  asked: { userId: number; congregationId: number },
  event: { id: number; templateId: number | null },
  posted: { intent: FormDataEntryValue | null; formData: FormData },
  checks: IntentChecks,
): Promise<boolean> {
  const kinds = kindsFilledBy(posted.intent)
  if (kinds.length === 0) return true
  const { userId, congregationId } = asked
  const named = await serviceScheduleNamed(db, posted.intent, posted.formData, checks, congregationId)
  const schedules = await db.schedule.findMany({
    where: { eventId: event.id, congregationId },
    select: { id: true, kind: true },
  })
  const targets: number[] = []
  for (const kind of kinds) {
    const scheduleKind = kind === 'part' ? ScheduleKind.Programme : ScheduleKind.Duty
    const ofKind = schedules.filter(schedule => schedule.kind === scheduleKind)
    // A service naming its duties schedule writes that one alone; one naming none of the meeting's duties schedules is
    // refused.
    const written = kind === 'service' && named != null ? ofKind.filter(schedule => schedule.id === named) : ofKind
    if (kind === 'service' && named != null && written.length === 0) return false
    // None of its kind yet: the intent starts it, which is what « Ajouter un planning » asks (canAddSchedule) of the
    // schedule template it would be made from; « Attribuer » alone never starts one.
    if (written.length === 0 && !(await startsSchedule(db, can, userId, event, scheduleKind, congregationId))) {
      return false
    }
    targets.push(...written.map(schedule => schedule.id))
  }
  if (targets.length === 0) return true
  const changeable = await changeableScheduleIds(db, can, userId, targets, congregationId)
  return targets.every(id => changeable.has(id))
}

/**
 * Whether the caller may start the event's schedule of that kind: « Gérer », or the responsible of the schedule
 * template its kind would make it from (its first of that kind, as the writer picks it). With no such template, only
 * « Gérer ».
 */
async function startsSchedule(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  userId: number,
  event: { templateId: number | null },
  kind: ScheduleKind,
  congregationId: number,
): Promise<boolean> {
  const link =
    event.templateId == null
      ? null
      : await db.eventKindScheduleTemplate.findFirst({
          where: { eventKindId: event.templateId, congregationId, scheduleTemplate: { kind } },
          orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
          select: { scheduleTemplateId: true },
        })
  if (link == null) return can(Permission.CanManagePrograms)
  return canAddSchedule(db, can, userId, { scheduleTemplateId: link.scheduleTemplateId }, congregationId)
}

/**
 * The duties schedule a service intent names, whose responsible alone the route then asks for: the one a service is
 * added to, or the one the service updated or deleted is in. Null when it names none, or an item of another event: the
 * route then asks for every duties schedule, and the intent refuses the item.
 */
export async function serviceScheduleNamed(
  db: TransactionClient,
  intent: FormDataEntryValue | null,
  formData: FormData,
  checks: IntentChecks,
  congregationId: number,
): Promise<number | null> {
  if (intent === 'add-service') {
    const posted = Number(formData.get('scheduleId'))
    return Number.isInteger(posted) && posted > 0 ? posted : null
  }
  if (intent !== 'update-service' && intent !== 'delete-service') return null
  const field = (name: string) => {
    const value = formData.get(name)
    return typeof value === 'string' && value !== '' ? value : undefined
  }
  const itemId = await checks.itemInEvent('service', {
    itemId: field('serviceItemId'),
    legacyId: field('serviceAssignmentId'),
  })
  if (itemId == null) return null
  const item = await db.item.findFirst({
    where: { id: itemId, congregationId },
    select: { scheduleId: true, eventId: true },
  })
  if (item == null) return null
  if (item.scheduleId != null) return item.scheduleId
  // A service of no schedule (written before schedules) is the first duties schedule's, as the editor shows it.
  const first = await db.schedule.findFirst({
    where: { eventId: item.eventId, kind: ScheduleKind.Duty, congregationId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  return first?.id ?? null
}

/** Whether the caller may fill and change every schedule an item intent writes (plan §10, D31, D38). */
export async function writesItems(
  db: TransactionClient,
  can: (permission: Permission) => boolean,
  asked: { userId: number; congregationId: number },
  event: { id: number; templateId: number | null },
  posted: { intent: FormDataEntryValue | null; formData: FormData },
  checks: IntentChecks,
): Promise<boolean> {
  // An intent writing no item is not this check's to let through: the event's own fields ask for the event's right.
  if (kindsFilledBy(posted.intent).length === 0) return false
  return (
    (await fillsWhatIntentWrites(db, can, asked, event, posted, checks)) &&
    (await changesWhatIntentWrites(db, can, asked, event, posted, checks))
  )
}
