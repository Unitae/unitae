import { parseWithZod } from '@conform-to/zod/v4'
import { partAllowedRolesToWrite } from '~/features/events/model/allowed-roles-write'
import { eventDatesOf } from '~/features/events/model/event-days'
import {
  addPartSchema,
  addServiceSchema,
  deletePartSchema,
  deleteServiceSchema,
  updateEventRefusals,
  updateEventSchema,
  updatePartSchema,
  updateServiceSchema,
} from '~/features/events/schemas/program-edit.schema'
import {
  addPartAssignment,
  addServicePartAssignment,
  deletePartAssignment,
  deleteServicePartAssignment,
  type UpdateEventFields,
  updateEvent,
  updatePartAssignment,
  updateServicePartAssignment,
} from '~/features/events/server/event-parts.server'
import type { ItemKind } from '~/features/events/server/item-projection.server'
import { type FreedPart, setMeetingPartRooms } from '~/features/events/server/meeting-part-rooms.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import { fieldRefusalErrors, saveEventFieldAnswers } from './_event-field-answers.server'

export type IntentResult = { message: string | null; freed?: FreedPart } | { reply: () => unknown }

type EditIntent =
  | 'update-event'
  | 'add-part'
  | 'update-part'
  | 'delete-part'
  | 'add-service'
  | 'update-service'
  | 'delete-service'

/**
 * The schedule each intent fills, whose fill and change rights the route checks (plan §10, D31, D38); an intent filling
 * none changes the event itself, which asks for the event's right (D54). Complete over the intents, so a new one does
 * not compile until someone decides it. Moving the event to another kind is « Changer le type » on the event page
 * (D40), never an intent of the editor.
 */
const FILL_INTENT_KINDS: Readonly<Record<EditIntent, readonly ItemKind[]>> = {
  'update-event': [],
  'add-part': ['part'],
  'update-part': ['part'],
  'delete-part': ['part'],
  'add-service': ['service'],
  'update-service': ['service'],
  'delete-service': ['service'],
}

const isEditIntent = (intent: string): intent is EditIntent => Object.hasOwn(FILL_INTENT_KINDS, intent)

/** The schedules an intent fills on the event, none for an intent it does not know. */
export function kindsFilledBy(intent: FormDataEntryValue | null): readonly ItemKind[] {
  const name = String(intent)
  return isEditIntent(name) ? FILL_INTENT_KINDS[name] : []
}

/** The decisions that depend on who is asking, made by the route. */
export interface IntentChecks {
  /**
   * The item a form names (its id, or the old row's from a form of the previous image), when it belongs to the event
   * the caller was authorised on; null otherwise. The writers find it by its id alone, so an id from another event of
   * the congregation would otherwise ride on this event's check.
   */
  itemInEvent: (kind: ItemKind, posted: { itemId?: string; legacyId?: string }) => Promise<number | null>
}

/** The reply refusing a part or service of another event. */
function notInEvent(submission: { reply: (options: { formErrors: string[] }) => unknown }): IntentResult {
  return { reply: () => submission.reply({ formErrors: [m.programs_edit_not_in_event()] }) }
}

export function handleEditIntent(
  intent: FormDataEntryValue | null,
  formData: FormData,
  db: TransactionClient,
  eventId: number,
  congregationId: number,
  userId: number,
  timezone: string,
  checks: IntentChecks,
  /**
   * The event as stored: whole days or a moment (D14), what « Modifier la réunion » asks of it whatever a form sends;
   * and whether its kind counts in attendance, when it lasts one day (D23).
   */
  stored: { allDay: boolean; counted: boolean },
): Promise<IntentResult | null> {
  const handlers: Record<EditIntent, () => Promise<IntentResult | null>> = {
    'update-event': () => handleUpdateEvent(formData, db, eventId, congregationId, userId, timezone, stored),
    'add-part': () => handleAddPart(formData, db, eventId, congregationId, userId),
    'update-part': () => handleUpdatePart(formData, db, congregationId, userId, checks),
    'delete-part': () => handleDeletePart(formData, db, congregationId, checks),
    'add-service': () => handleAddService(formData, db, eventId, congregationId, userId),
    'update-service': () => handleUpdateService(formData, db, congregationId, userId, checks),
    'delete-service': () => handleDeleteService(formData, db, congregationId, checks),
  }
  const name = String(intent)
  return isEditIntent(name) ? handlers[name]() : Promise.resolve(null)
}

/** Whole days, whatever the kind: the form names the first and the last. */
const WHOLE_DAYS = { wholeDays: true, durationDays: 1, startTime: '', endTime: '' }

async function handleUpdateEvent(
  formData: FormData,
  db: TransactionClient,
  eventId: number,
  congregationId: number,
  actorId: number,
  timezone: string,
  { allDay, counted }: { allDay: boolean; counted: boolean },
): Promise<IntentResult> {
  const submission = parseWithZod(formData, { schema: updateEventSchema })
  if (submission.status !== 'success') return submission
  // A moment or whole days as the event is stored, before anything is saved.
  const fields = updateEventRefusals(submission.value, allDay, counted)
  if (fields != null) return { reply: () => submission.reply({ fieldErrors: fields }) }

  // Its kind's questions first, all or none (D15, D60): a refused answer saves nothing of the form.
  const refused = await saveEventFieldAnswers(db, eventId, formData, congregationId, actorId)
  if (refused != null) return { reply: () => submission.reply({ fieldErrors: fieldRefusalErrors(refused) }) }
  const { name, date: dateStr, startTime: startTimeStr, endTime: endTimeStr, lastDay } = submission.value
  const payload: UpdateEventFields = { name }

  // Whole days (D14, D59): from the first day's start to the last day's end, in the congregation's zone.
  if (allDay && lastDay != null) {
    const { startDate, endDate } = eventDatesOf(WHOLE_DAYS, dateStr, timezone, lastDay)
    Object.assign(payload, { startDate, endDate })
  } else if (!allDay && dateStr && startTimeStr) {
    const startDate = combineLocalDateTime(dateStr, startTimeStr, timezone)
    if (!Number.isNaN(startDate.getTime())) payload.startDate = startDate
  }
  if (!allDay && dateStr && endTimeStr) {
    const endDate = combineLocalDateTime(dateStr, endTimeStr, timezone)
    if (!Number.isNaN(endDate.getTime())) payload.endDate = endDate
  }

  await updateEvent(db, eventId, congregationId, payload, actorId)
  return { message: m.programs_edit_event_updated() }
}

async function handleAddPart(
  formData: FormData,
  db: TransactionClient,
  eventId: number,
  congregationId: number,
  actorId: number,
): Promise<IntentResult> {
  const submission = parseWithZod(formData, { schema: addPartSchema })
  if (submission.status !== 'success') return submission

  const {
    partName,
    partSection,
    partTrack,
    partTrackOrder,
    partOrder,
    partDuration,
    partAllowExternalSpeaker,
    partSpeakerLabel,
    partReaderLabel,
    partPresetId,
    allowedSpeakerRoleIds,
    allowedReaderRoleIds,
    managedRoleSlots,
    ...where
  } = submission.value
  const added = await addPartAssignment(
    db,
    {
      eventId,
      name: partName,
      section: partSection,
      track: partTrack,
      trackOrder: partTrackOrder ?? null,
      order: partOrder,
      durationMin: partDuration ?? null,
      allowExternalSpeaker: partAllowExternalSpeaker,
      speakerLabel: partSpeakerLabel ?? null,
      readerLabel: partReaderLabel ?? null,
      presetId: partPresetId,
      ...partAllowedRolesToWrite({ managedSlots: managedRoleSlots, allowedSpeakerRoleIds, allowedReaderRoleIds }),
      congregationId,
    },
    actorId,
  )
  // A new part is held in the main room (its track left blank); « Où » adds its other rooms.
  const held = await holdInMeetingRooms(db, added.id, partName, where, congregationId, actorId)
  if (held != null && 'reply' in held) return { reply: () => submission.reply({ formErrors: [held.reply] }) }
  return { message: m.programs_edit_part_added() }
}

async function handleUpdatePart(
  formData: FormData,
  db: TransactionClient,
  congregationId: number,
  actorId: number,
  checks: IntentChecks,
): Promise<IntentResult> {
  const submission = parseWithZod(formData, { schema: updatePartSchema })
  if (submission.status !== 'success') return submission
  const partAssignmentId = await checks.itemInEvent('part', {
    itemId: submission.value.partItemId,
    legacyId: submission.value.partAssignmentId,
  })
  if (partAssignmentId == null) return notInEvent(submission)

  const {
    partName,
    partSection,
    partTrack,
    partTrackOrder,
    partOrder,
    partDuration,
    partAllowExternalSpeaker,
    partSpeakerLabel,
    partReaderLabel,
    partPresetId,
    allowedSpeakerRoleIds,
    allowedReaderRoleIds,
    managedRoleSlots,
    ...where
  } = submission.value
  await updatePartAssignment(
    db,
    partAssignmentId,
    {
      name: partName,
      section: partSection,
      // With « Où », its rooms are its rows: its « Salle » is not a field any more.
      ...(where.partRoomsManaged ? {} : { track: partTrack, trackOrder: partTrackOrder ?? null }),
      order: partOrder,
      durationMin: partDuration ?? null,
      allowExternalSpeaker: partAllowExternalSpeaker,
      speakerLabel: partSpeakerLabel ?? null,
      readerLabel: partReaderLabel ?? null,
      presetId: partPresetId,
      ...partAllowedRolesToWrite({ managedSlots: managedRoleSlots, allowedSpeakerRoleIds, allowedReaderRoleIds }),
    },
    congregationId,
    actorId,
  )
  const held = await holdInMeetingRooms(db, partAssignmentId, partName, where, congregationId, actorId)
  if (held != null && 'reply' in held) return { reply: () => submission.reply({ formErrors: [held.reply] }) }
  return { message: m.programs_edit_event_updated(), freed: held?.freed }
}

/**
 * « Où » on a meeting's part, when the form sent it (an older meeting's copy keeps its « Salle »): its rooms, and who
 * a room it left freed. A room of another meeting is refused, as an id of another event is.
 */
async function holdInMeetingRooms(
  db: TransactionClient,
  itemId: number,
  name: string,
  where: { partRoomsManaged: boolean; partRooms: number[]; partNewRooms: string[] },
  congregationId: number,
  actorId: number,
): Promise<{ freed: FreedPart } | { reply: string } | null> {
  if (!where.partRoomsManaged) return null
  const wanted = { roomIds: where.partRooms, newRooms: where.partNewRooms }
  const result = await setMeetingPartRooms(db, itemId, wanted, congregationId, actorId)
  if (result.outcome === 'foreign-room') return { reply: m.programs_edit_not_in_event() }
  return result.outcome === 'saved' ? { freed: { itemId, name, rooms: result.freed } } : null
}

async function handleDeletePart(
  formData: FormData,
  db: TransactionClient,
  congregationId: number,
  checks: IntentChecks,
): Promise<IntentResult> {
  const submission = parseWithZod(formData, { schema: deletePartSchema })
  if (submission.status !== 'success') return submission
  const partAssignmentId = await checks.itemInEvent('part', {
    itemId: submission.value.partItemId,
    legacyId: submission.value.partAssignmentId,
  })
  if (partAssignmentId == null) return notInEvent(submission)

  await deletePartAssignment(db, partAssignmentId, congregationId)
  return { message: m.programs_edit_part_deleted() }
}

async function handleAddService(
  formData: FormData,
  db: TransactionClient,
  eventId: number,
  congregationId: number,
  actorId: number,
): Promise<IntentResult> {
  const submission = parseWithZod(formData, { schema: addServiceSchema })
  if (submission.status !== 'success') return submission

  await addServicePartAssignment(
    db,
    {
      eventId,
      name: submission.value.serviceName,
      allowedRoleIds: submission.value.allowedRoleIds,
      congregationId,
      scheduleId: submission.value.scheduleId ?? null,
    },
    actorId,
  )
  return { message: m.programs_edit_service_added() }
}

async function handleUpdateService(
  formData: FormData,
  db: TransactionClient,
  congregationId: number,
  actorId: number,
  checks: IntentChecks,
): Promise<IntentResult> {
  const submission = parseWithZod(formData, { schema: updateServiceSchema })
  if (submission.status !== 'success') return submission
  const serviceAssignmentId = await checks.itemInEvent('service', {
    itemId: submission.value.serviceItemId,
    legacyId: submission.value.serviceAssignmentId,
  })
  if (serviceAssignmentId == null) return notInEvent(submission)

  await updateServicePartAssignment(
    db,
    serviceAssignmentId,
    { name: submission.value.serviceName, allowedRoleIds: submission.value.allowedRoleIds },
    congregationId,
    actorId,
  )
  return { message: m.programs_edit_event_updated() }
}

async function handleDeleteService(
  formData: FormData,
  db: TransactionClient,
  congregationId: number,
  checks: IntentChecks,
): Promise<IntentResult> {
  const submission = parseWithZod(formData, { schema: deleteServiceSchema })
  if (submission.status !== 'success') return submission
  const serviceAssignmentId = await checks.itemInEvent('service', {
    itemId: submission.value.serviceItemId,
    legacyId: submission.value.serviceAssignmentId,
  })
  if (serviceAssignmentId == null) return notInEvent(submission)

  await deleteServicePartAssignment(db, serviceAssignmentId, congregationId)
  return { message: m.programs_edit_service_deleted() }
}
