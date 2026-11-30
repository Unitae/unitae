import type { EventFieldValue, KindField, KindFieldType } from '~/features/events/model/kind-field.type'
import type { TransactionClient } from '~/shared/infra/db.server'

/** An event kind's questions, in their order (spec D15). */
export async function kindFieldsOf(
  db: TransactionClient,
  kindId: number,
  congregationId: number,
): Promise<KindField[]> {
  const fields = await db.eventKindField.findMany({
    where: { eventKindId: kindId, congregationId },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, type: true, options: true, showOnDocuments: true },
  })
  return fields.map(field => ({ ...field, type: field.type as KindFieldType }))
}

/** An event's answers, in its kind's order of questions. */
export async function eventFieldValuesOf(
  db: TransactionClient,
  eventId: number,
  congregationId: number,
): Promise<EventFieldValue[]> {
  return db.eventFieldValue.findMany({
    where: { eventId, congregationId },
    orderBy: [{ field: { order: 'asc' } }, { fieldId: 'asc' }],
    select: { fieldId: true, value: true, memberId: true },
  })
}

/**
 * What « Modifier la réunion » asks (D15, D60): the event's kind's questions, its answers, and the congregation's
 * people still with it when a question asks for a person. Nothing for an event with no kind.
 */
export async function eventFieldForm(
  db: TransactionClient,
  event: { id: number; templateId: number | null },
  congregationId: number,
): Promise<{
  fields: KindField[]
  answers: EventFieldValue[]
  people: { id: number; firstname: string | null; lastname: string | null }[]
}> {
  if (event.templateId == null) return { fields: [], answers: [], people: [] }
  const [fields, answers] = await Promise.all([
    kindFieldsOf(db, event.templateId, congregationId),
    eventFieldValuesOf(db, event.id, congregationId),
  ])
  const people = fields.some(field => field.type === 'person')
    ? await db.member.findMany({
        where: { congregationId, leftAt: null },
        select: { id: true, firstname: true, lastname: true },
        orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }, { id: 'asc' }],
      })
    : []
  return { fields, answers, people }
}
