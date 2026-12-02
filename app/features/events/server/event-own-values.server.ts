import { repetitionOriginOf } from '~/features/events/server/event-own-values.queries'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** What « revenir à … » puts back: the event's name, its day and hours, or its answer to one question. */
export type RevertTarget = 'name' | 'when' | { fieldId: number }

/**
 * « revenir à … » (spec D55, §5.6): puts one of an event's values back to its repetition's — its name, its day and hours
 * on the day it stands for, or its answer to a question (none when the repetition has none). The event stays changed on
 * its own (D21) while anything else still differs from its repetition, and no longer once nothing does. Returns false for
 * an event no repetition holds.
 */
export async function revertToRepetition(
  db: TransactionClient,
  eventId: number,
  target: RevertTarget,
  ctx: { congregationId: number; actorId: number; timeZone: string },
): Promise<boolean> {
  const { congregationId } = ctx
  const origin = await repetitionOriginOf(db, eventId, congregationId, ctx.timeZone)
  if (origin == null) return false
  const where = { id_congregationId: { id: eventId, congregationId } }
  if (target === 'name') await db.event.update({ where, data: { name: origin.name } })
  else if (target === 'when') {
    await db.event.update({ where, data: { startDate: origin.startDate, endDate: origin.endDate } })
  } else {
    const answer = origin.answers.find(each => each.fieldId === target.fieldId)
    await db.eventFieldValue.deleteMany({ where: { eventId, fieldId: target.fieldId, congregationId } })
    if (answer != null) {
      await db.eventFieldValue.create({
        data: { eventId, fieldId: target.fieldId, value: answer.value, memberId: answer.memberId, congregationId },
      })
    }
  }
  const event = await db.event.findFirstOrThrow({
    where: { id: eventId, congregationId },
    select: {
      name: true,
      startDate: true,
      endDate: true,
      fieldValues: { select: { fieldId: true, value: true, memberId: true } },
    },
  })
  const answers = new Map(event.fieldValues.map(answer => [answer.fieldId, answer]))
  const sameAnswers =
    origin.answers.every(answer => {
      const held = answers.get(answer.fieldId)
      return held != null && held.value === answer.value && held.memberId === answer.memberId
    }) && event.fieldValues.every(answer => origin.answers.some(each => each.fieldId === answer.fieldId))
  const own =
    event.name !== origin.name ||
    event.startDate.getTime() !== origin.startDate.getTime() ||
    event.endDate.getTime() !== origin.endDate.getTime() ||
    !sameAnswers
  await db.event.update({ where, data: { changedOnce: own } })
  audit({
    action: AuditAction.EventUpdated,
    congregationId,
    actorId: ctx.actorId,
    entityType: 'Event',
    entityId: eventId,
    metadata: { fields: [typeof target === 'string' ? target : `field-${target.fieldId}`], revertedTo: 'repetition' },
  })
  return true
}
