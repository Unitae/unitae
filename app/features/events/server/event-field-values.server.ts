import { FIELD_VALUE_MAX, isLocalDay, isWebLink, type KindFieldType } from '~/features/events/model/kind-field.type'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// An event's answers to its kind's questions (spec D15, D60). A « person » answer names a member of the congregation,
// with no assignment and no notice. The route checks the right to change the event first (canChangeEvent).

/** One answer as the form sends it: text for most types, a member for a person; blank clears it. */
export interface FieldAnswer {
  fieldId: number
  value?: string
  memberId?: number | null
}

export type FieldAnswerRefusal = 'field' | 'value'

type Stored = { value: string; memberId: number | null }

/** A text answer as stored, null to clear it, or 'value' when its question cannot take it. */
function textAnswerOf(type: Exclude<KindFieldType, 'person'>, options: string[], raw: string): Stored | null | 'value' {
  const value = sanitizeText(type === 'longText' ? raw : raw.replace(/\s+/g, ' ')).trim()
  if (value.length === 0) return null
  const fits =
    type === 'date'
      ? isLocalDay(value)
      : value.length <= FIELD_VALUE_MAX[type] &&
        (type !== 'choice' || options.includes(value)) &&
        (type !== 'link' || isWebLink(value))
  return fits ? { value, memberId: null } : 'value'
}

/** The answer as stored, null to clear it, or why it is refused. */
async function answerOf(
  db: TransactionClient,
  type: KindFieldType,
  options: string[],
  answer: FieldAnswer,
  congregationId: number,
): Promise<Stored | null | 'value'> {
  if (type !== 'person') return textAnswerOf(type, options, answer.value ?? '')
  if (answer.memberId == null) return null
  const member = await db.member.findFirst({ where: { id: answer.memberId, congregationId }, select: { id: true } })
  return member == null ? 'value' : { value: '', memberId: member.id }
}

/**
 * Saves an event's answers to the questions named, all or none: an answer its question cannot take refuses the batch,
 * naming the question. A blank answer clears it. Only what changed is written and logged. Null for an event of another
 * congregation.
 */
export async function setEventFieldValues(
  db: TransactionClient,
  eventId: number,
  answers: FieldAnswer[],
  congregationId: number,
  actorId: number,
): Promise<{ ok: true } | { ok: false; reason: FieldAnswerRefusal; fieldId: number } | null> {
  const event = await db.event.findFirst({ where: { id: eventId, congregationId }, select: { templateId: true } })
  if (event == null) return null
  const fields = await db.eventKindField.findMany({
    where: { id: { in: answers.map(answer => answer.fieldId) }, congregationId },
    select: { id: true, eventKindId: true, type: true, options: true },
  })
  const saved = await db.eventFieldValue.findMany({
    where: { eventId, congregationId },
    select: { fieldId: true, value: true, memberId: true },
  })
  const planned = await planWrites(db, event.templateId, answers, fields, saved, congregationId)
  if (!Array.isArray(planned)) return planned
  const writes = planned
  if (writes.length === 0) return { ok: true }
  for (const { fieldId, next } of writes) {
    if (next == null) {
      await db.eventFieldValue.deleteMany({ where: { eventId, fieldId, congregationId } })
    } else {
      await db.eventFieldValue.upsert({
        where: { eventId_fieldId: { eventId, fieldId } },
        create: { eventId, fieldId, ...next, congregationId },
        update: next,
      })
    }
  }
  await auditInTransaction(db, {
    action: AuditAction.EventFieldValuesChanged,
    congregationId,
    actorId,
    entityType: 'Event',
    entityId: eventId,
    metadata: { fields: writes.map(write => write.fieldId) },
  })
  return { ok: true }
}

type Write = { fieldId: number; next: Stored | null }
type Refusal = { ok: false; reason: FieldAnswerRefusal; fieldId: number }

/** What changes, each answer checked against its question; the first refused answer stops it. */
async function planWrites(
  db: TransactionClient,
  kindId: number | null,
  answers: FieldAnswer[],
  fields: { id: number; eventKindId: number; type: string; options: string[] }[],
  saved: { fieldId: number; value: string; memberId: number | null }[],
  congregationId: number,
): Promise<Write[] | Refusal> {
  const writes: Write[] = []
  for (const answer of answers) {
    const field = fields.find(each => each.id === answer.fieldId)
    // Only a question of the event's own kind.
    if (field == null || field.eventKindId !== kindId) return { ok: false, reason: 'field', fieldId: answer.fieldId }
    const next = await answerOf(db, field.type as KindFieldType, field.options, answer, congregationId)
    if (next === 'value') return { ok: false, reason: 'value', fieldId: answer.fieldId }
    const was = saved.find(each => each.fieldId === answer.fieldId)
    const same = next == null ? was == null : was?.value === next.value && was?.memberId === next.memberId
    if (!same) writes.push({ fieldId: answer.fieldId, next })
  }
  return writes
}
