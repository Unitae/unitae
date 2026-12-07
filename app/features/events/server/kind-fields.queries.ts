import type { EventFieldValue, KindField, KindFieldType } from '~/features/events/model/kind-field.type'
import type { TransactionClient } from '~/shared/infra/db.server'

/** An event kind's questions, in their order. */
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

/**
 * An event's answers, in its kind's order of questions; with a kind, only the answers to that kind's questions (those
 * to another's stay stored after « Changer le type », unread).
 */
export function eventFieldValuesOf(
  db: TransactionClient,
  eventId: number,
  congregationId: number,
  kindId?: number,
): Promise<EventFieldValue[]> {
  return db.eventFieldValue.findMany({
    where: { eventId, congregationId, ...(kindId == null ? {} : { field: { eventKindId: kindId } }) },
    orderBy: [{ field: { order: 'asc' } }, { fieldId: 'asc' }],
    select: { fieldId: true, value: true, memberId: true },
  })
}

/**
 * What « Modifier la réunion » asks: the event's kind's questions, its answers to them, and, when a question
 * asks for a person, the congregation's people still with it and, apart, those an answer names who have left since (the
 * form offers each only in the question naming them). Nothing for an event with no kind.
 */
export async function eventFieldForm(
  db: TransactionClient,
  event: { id: number; templateId: number | null },
  congregationId: number,
): Promise<{
  fields: KindField[]
  answers: EventFieldValue[]
  people: { id: number; firstname: string | null; lastname: string | null }[]
  named: { id: number; firstname: string | null; lastname: string | null }[]
}> {
  if (event.templateId == null) return { fields: [], answers: [], people: [], named: [] }
  // One query at a time: the transaction client runs one query at a time.
  const fields = await kindFieldsOf(db, event.templateId, congregationId)
  const answers = await eventFieldValuesOf(db, event.id, congregationId, event.templateId)
  const namedIds = answers.flatMap(answer => (answer.memberId == null ? [] : [answer.memberId]))
  const asksPerson = fields.some(field => field.type === 'person')
  const select = { id: true, firstname: true, lastname: true } as const
  // One query at a time: the transaction client runs one query at a time.
  const people = asksPerson
    ? await db.member.findMany({
        where: { congregationId, leftAt: null },
        select,
        orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }, { id: 'asc' }],
      })
    : []
  const named = asksPerson
    ? await db.member.findMany({
        where: { congregationId, id: { in: namedIds }, leftAt: { not: null } },
        select,
        orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }, { id: 'asc' }],
      })
    : []
  return { fields, answers, people, named }
}

/** An answered question as the event's page shows it: a person by their name. */
export interface EventFact {
  name: string
  type: KindFieldType
  value: string
}

/** The event's answered questions of its current kind, in their order, for its page. */
export async function eventFactsOf(
  db: TransactionClient,
  eventId: number,
  congregationId: number,
): Promise<EventFact[]> {
  const event = await db.event.findFirst({ where: { id: eventId, congregationId }, select: { templateId: true } })
  if (event?.templateId == null) return []
  const answers = await db.eventFieldValue.findMany({
    where: { eventId, congregationId, field: { eventKindId: event.templateId } },
    orderBy: [{ field: { order: 'asc' } }, { fieldId: 'asc' }],
    select: {
      value: true,
      field: { select: { name: true, type: true } },
      member: { select: { firstname: true, lastname: true } },
    },
  })
  return answers.map(answer => ({
    name: answer.field.name,
    type: answer.field.type as KindFieldType,
    value:
      answer.member == null
        ? answer.value
        : [answer.member.firstname, answer.member.lastname].filter(Boolean).join(' '),
  }))
}
