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
