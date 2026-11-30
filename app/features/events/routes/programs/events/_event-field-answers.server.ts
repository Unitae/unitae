import type { KindFieldType } from '~/features/events'
import { eventFieldForm, type FieldAnswer, setEventFieldValues } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// « Modifier la réunion » answers its kind's questions (spec D15, D60): one form field per question, `field-<id>`, a
// person by their member id (« none » for no one). A question the form did not send is left as it is, so an older tab
// never clears an answer it did not show.

const ID = /^[1-9][0-9]*$/
// What the form sends for a choice left unanswered (Radix refuses an empty item value).
const NO_CHOICE = '__none__'

/** The answers a form sends, for the questions given. */
export function answersFrom(formData: FormData, fields: readonly { id: number; type: KindFieldType }[]): FieldAnswer[] {
  return fields.flatMap((field): FieldAnswer[] => {
    const raw = formData.get(`field-${field.id}`)
    if (typeof raw !== 'string') return []
    if (field.type === 'choice' && raw === NO_CHOICE) return [{ fieldId: field.id, value: '' }]
    if (field.type !== 'person') return [{ fieldId: field.id, value: raw }]
    return [{ fieldId: field.id, memberId: ID.test(raw) ? Number(raw) : null }]
  })
}

/** Saves the event's answers, all or none: the question an answer is refused for, or null once saved. */
export async function saveEventFieldAnswers(
  db: TransactionClient,
  eventId: number,
  formData: FormData,
  congregationId: number,
  actorId: number,
): Promise<number | null> {
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId },
    select: { id: true, templateId: true },
  })
  if (event == null) return null
  const { fields } = await eventFieldForm(db, event, congregationId)
  const answers = answersFrom(formData, fields)
  if (answers.length === 0) return null
  const saved = await setEventFieldValues(db, event.id, answers, congregationId, actorId)
  return saved == null || saved.ok ? null : saved.fieldId
}
