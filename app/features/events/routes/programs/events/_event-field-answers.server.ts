import { type KindFieldType, normalisedLine } from '~/features/events'
import {
  eventFieldForm,
  type FieldAnswer,
  type FieldAnswerRefusal,
  setEventFieldValues,
} from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'

// « Modifier la réunion » and « Créer un nouvel évènement » answer the kind's questions (spec D15, D60): one form field per
// question, `field-<id>`, a person by their member id (empty for no one). A question the form did not send is left as
// it is, so an older tab never clears an answer it did not show.

const ID = /^[1-9][0-9]*$/
// What the form sends for a choice left unanswered (Radix refuses an empty item value).
const NO_CHOICE = '__none__'

const REFUSALS: Record<FieldAnswerRefusal, () => string> = {
  long: () => m.programs_edit_field_refused_long(),
  link: () => m.programs_edit_field_refused_link(),
  choice: () => m.programs_edit_field_refused_choice(),
  date: () => m.programs_edit_field_refused_date(),
  person: () => m.programs_edit_field_refused_person(),
  field: () => m.programs_edit_field_refused(),
}

/** A refused answer as the form shows it: under its question, saying why. */
export function fieldRefusalErrors(refusal: { fieldId: number; reason: FieldAnswerRefusal }) {
  return { [`field-${refusal.fieldId}`]: [REFUSALS[refusal.reason]()] }
}

/** The answers a form sends, for the questions given; a person that is no member id is sent as is, to be refused. */
export function answersFrom(formData: FormData, fields: readonly { id: number; type: KindFieldType }[]): FieldAnswer[] {
  return fields.flatMap((field): FieldAnswer[] => {
    const raw = formData.get(`field-${field.id}`)
    if (typeof raw !== 'string') return []
    if (field.type === 'choice' && raw === NO_CHOICE) return [{ fieldId: field.id, value: '' }]
    if (field.type !== 'person') return [{ fieldId: field.id, value: raw }]
    if (raw === '') return [{ fieldId: field.id, memberId: null }]
    return [{ fieldId: field.id, memberId: ID.test(raw) ? Number(raw) : Number.NaN }]
  })
}

const isBlank = (answer: FieldAnswer) =>
  answer.memberId === null || (answer.value != null && normalisedLine(answer.value) === '')

/**
 * Saves the event's answers, all or none: the question an answer is refused for and why, or null once saved.
 * `keepGiven`: a blank answer is left out rather than clearing one (« Créer un nouvel évènement », which has none to clear).
 */
export async function saveEventFieldAnswers(
  db: TransactionClient,
  eventId: number,
  formData: FormData,
  congregationId: number,
  actorId: number,
  options: { keepGiven?: boolean } = {},
): Promise<{ fieldId: number; reason: FieldAnswerRefusal } | null> {
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId },
    select: { id: true, templateId: true },
  })
  if (event == null) return null
  const { fields } = await eventFieldForm(db, event, congregationId)
  const sent = answersFrom(formData, fields)
  const answers = options.keepGiven ? sent.filter(answer => !isBlank(answer)) : sent
  if (answers.length === 0) return null
  const saved = await setEventFieldValues(db, event.id, answers, congregationId, actorId)
  return saved == null || saved.ok ? null : { fieldId: saved.fieldId, reason: saved.reason }
}
