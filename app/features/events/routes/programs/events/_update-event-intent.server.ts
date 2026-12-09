import { parseWithZod } from '@conform-to/zod/v4'
import { readAudienceField } from '~/features/events/model/audience-form'
import { eventDatesOf } from '~/features/events/model/event-days'
import { readEventFormat } from '~/features/events/model/event-format.type'
import { updateEventRefusals, updateEventSchema } from '~/features/events/schemas/program-edit.schema'
import { audienceRefusalMessage, setEventAudience } from '~/features/events/server/event-audience.server'
import { type UpdateEventFields, updateEvent } from '~/features/events/server/event-record.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { inSavepoint } from '~/shared/infra/savepoint.server'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import type { IntentResult } from './_edit-event-intents.server'
import { fieldRefusalErrors, saveEventFieldAnswers } from './_event-field-answers.server'

/** Whole days, whatever the kind: the form names the first and the last. */
const WHOLE_DAYS = { wholeDays: true, durationDays: 1, startTime: '', endTime: '' }

/** A part of the form refused: nothing of it is saved, the field named. */
class FormRefused extends Error {
  constructor(readonly fieldErrors: Record<string, string[]>) {
    super('form refused')
  }
}

/**
 * « Modifier la réunion » on the event itself: its name, its day and hours or its first and last day, its
 * answers and who it is for.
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

  // Its kind's questions, all or none, and who it is for: a refusal saves nothing of the form.
  const audience = readAudienceField(formData)
  try {
    await inSavepoint(db, async () => {
      const refused = await saveEventFieldAnswers(db, eventId, formData, congregationId, actorId)
      if (refused != null) throw new FormRefused(fieldRefusalErrors(refused))
      if (audience === undefined) return
      const set = await setEventAudience(db, eventId, audience, { congregationId, actorId })
      if (set != null && 'refused' in set) throw new FormRefused({ audience: [audienceRefusalMessage(set.refused)] })
    })
  } catch (error) {
    if (error instanceof FormRefused) return { reply: () => submission.reply({ fieldErrors: error.fieldErrors }) }
    throw error
  }
  const { name, date: dateStr, startTime: startTimeStr, endTime: endTimeStr, lastDay } = submission.value
  const payload: UpdateEventFields = { name }

  // Whole days: from the first day's start to the last day's end, in the congregation's zone.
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

  // « Format » as the form sent it: left alone when the form has no such field.
  const format = readEventFormat(formData.get('format'))
  if (format !== undefined) payload.format = format

  await updateEvent(db, eventId, congregationId, payload, actorId)
  return { message: m.programs_edit_event_updated() }
}
