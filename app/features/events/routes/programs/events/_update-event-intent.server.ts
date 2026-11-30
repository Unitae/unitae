import { parseWithZod } from '@conform-to/zod/v4'
import { eventDatesOf } from '~/features/events/model/event-days'
import { updateEventRefusals, updateEventSchema } from '~/features/events/schemas/program-edit.schema'
import { type UpdateEventFields, updateEvent } from '~/features/events/server/event-parts.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import type { IntentResult } from './_edit-event-intents.server'
import { fieldRefusalErrors, saveEventFieldAnswers } from './_event-field-answers.server'

/** Whole days, whatever the kind: the form names the first and the last. */
const WHOLE_DAYS = { wholeDays: true, durationDays: 1, startTime: '', endTime: '' }

/**
 * « Modifier la réunion » on the event itself: its name, and its day and hours or its first and last day (D14, D59).
 */
export async function handleUpdateEvent(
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
