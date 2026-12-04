import {
  type AnswerRefusal,
  checkTextAnswer,
  type KindFieldType,
  normalisedLine,
} from '~/features/events/model/kind-field.type'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { sanitizeText } from '~/shared/utils/sanitize-text'

// An event's answers to its kind's questions (spec D15, D60). A « person » answer names a member of the congregation,
// with no assignment and no notice. The route checks the right to change the event first (canChangeEvent).

/** One answer as the form sends it: text for most types, a member for a person (null clears it); blank clears it. */
export interface FieldAnswer {
  fieldId: number
  value?: string
  memberId?: number | null
}

export type FieldAnswerRefusal = AnswerRefusal

type Stored = { value: string; memberId: number | null }
type Saved = { fieldId: number; value: string; memberId: number | null }
type Field = { id: number; eventKindId: number; type: string; options: string[] }
type Write = { fieldId: number; next: Stored | null }
type Refusal = { ok: false; reason: FieldAnswerRefusal; fieldId: number }

/** Whether the form sends the answer already stored: kept as it is, even when its question would now refuse it. */
function unchanged(type: KindFieldType, answer: FieldAnswer, was: Saved | undefined): boolean {
  if (was == null) return false
  if (type === 'person') return answer.memberId === was.memberId
  const raw = answer.value ?? ''
  return (type === 'longText' ? sanitizeText(raw).trim() : normalisedLine(raw)) === was.value
}

/** The answer as stored, null to clear it, or why it is refused. */
async function answerOf(
  db: TransactionClient,
  field: Field,
  answer: FieldAnswer,
  congregationId: number,
): Promise<{ next: Stored | null } | { reason: FieldAnswerRefusal }> {
  const type = field.type as KindFieldType
  if (type !== 'person') {
    const checked = checkTextAnswer(type, field.options, answer.value ?? '')
    if (!checked.ok) return { reason: checked.reason }
    return { next: checked.value == null ? null : { value: checked.value, memberId: null } }
  }
  if (answer.memberId == null) return { next: null }
  if (!Number.isInteger(answer.memberId) || answer.memberId <= 0) return { reason: 'person' }
  // Someone still with the congregation: one who has left stays only as an answer already given (unchanged).
  const member = await db.member.findFirst({
    where: { id: answer.memberId, congregationId, leftAt: null },
    select: { id: true },
  })
  return member == null ? { reason: 'person' } : { next: { value: '', memberId: member.id } }
}

/** What changes, each answer checked against its question; the first refused answer stops it. */
async function planWrites(
  db: TransactionClient,
  kindId: number | null,
  answers: FieldAnswer[],
  fields: Field[],
  saved: Saved[],
  congregationId: number,
): Promise<Write[] | Refusal> {
  const writes: Write[] = []
  for (const answer of answers) {
    const field = fields.find(each => each.id === answer.fieldId)
    // Only a question of the event's own kind.
    if (field == null || field.eventKindId !== kindId) return { ok: false, reason: 'field', fieldId: answer.fieldId }
    const was = saved.find(each => each.fieldId === answer.fieldId)
    if (unchanged(field.type as KindFieldType, answer, was)) continue
    const checked = await answerOf(db, field, answer, congregationId)
    if ('reason' in checked) return { ok: false, reason: checked.reason, fieldId: answer.fieldId }
    if (checked.next != null || was != null) writes.push({ fieldId: answer.fieldId, next: checked.next })
  }
  return writes
}

/**
 * Saves an event's answers to the questions named, all or none: an answer its question cannot take refuses the batch,
 * naming the question and why. The answer already stored is kept as it is, even one its question would now refuse (an
 * option renamed since, a restored one). A blank answer clears it. Only what changed is written and logged. Null for an
 * event of another congregation.
 */
export async function setEventFieldValues(
  db: TransactionClient,
  eventId: number,
  answers: FieldAnswer[],
  congregationId: number,
  actorId: number,
): Promise<{ ok: true } | Refusal | null> {
  const event = await db.event.findFirst({ where: { id: eventId, congregationId }, select: { templateId: true } })
  if (event == null) return null
  const [fields, saved] = await Promise.all([
    db.eventKindField.findMany({
      where: { id: { in: answers.map(answer => answer.fieldId) }, congregationId },
      select: { id: true, eventKindId: true, type: true, options: true },
    }),
    db.eventFieldValue.findMany({
      where: { eventId, congregationId },
      select: { fieldId: true, value: true, memberId: true },
    }),
  ])
  const writes = await planWrites(db, event.templateId, answers, fields, saved, congregationId)
  if (!Array.isArray(writes)) return writes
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
  // Its last change moves with its answers: a calendar showing them takes them again (the feed, D81).
  await db.event.updateMany({ where: { id: eventId, congregationId }, data: { updatedAt: new Date() } })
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
