import { type AudienceRefusal, FOR_EVERYONE, sameAudience } from '~/features/events/model/audience'
import { audienceOf, setEventAudience } from '~/features/events/server/event-audience.server'
import { repetitionOriginOf } from '~/features/events/server/event-own-values.queries'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** What « revenir à … » puts back: the event's name, its day and hours, who it is for, or its answer to one question. */
export type RevertTarget = 'name' | 'when' | 'audience' | 'format' | { fieldId: number }

/**
 * « revenir à … »: puts one of an event's values back to its repetition's — its name, its day and hours
 * on the day it stands for, its format, who it is for, or its answer to a question (none when the repetition has none). The event stays changed on
 * its own while anything else still differs from its repetition, and no longer once nothing does. Returns false for
 * an event no repetition holds, and why an audience is refused: its kind is counted for the averages. The
 * repetition's audience goes back as the repetition holds it, someone who has left meanwhile or nobody left included.
 */
export async function revertToRepetition(
  db: TransactionClient,
  eventId: number,
  target: RevertTarget,
  ctx: { congregationId: number; actorId: number; timeZone: string },
): Promise<boolean | { refused: AudienceRefusal }> {
  const { congregationId } = ctx
  const origin = await repetitionOriginOf(db, eventId, congregationId, ctx.timeZone)
  if (origin == null) return false
  const where = { id_congregationId: { id: eventId, congregationId } }
  if (target === 'name') await db.event.update({ where, data: { name: origin.name } })
  else if (target === 'format') await db.event.update({ where, data: { format: origin.format } })
  else if (target === 'when') {
    await db.event.update({ where, data: { startDate: origin.startDate, endDate: origin.endDate } })
  } else if (target === 'audience') {
    const set = await setEventAudience(db, eventId, origin.audience, { ...ctx, held: origin.audience })
    if (set == null) return false
    if ('refused' in set) return set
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
      format: true,
      fieldValues: { select: { fieldId: true, value: true, memberId: true } },
    },
  })
  const audience = (await audienceOf(db, { eventId }, congregationId)) ?? FOR_EVERYONE
  const own =
    event.name !== origin.name ||
    event.startDate.getTime() !== origin.startDate.getTime() ||
    event.endDate.getTime() !== origin.endDate.getTime() ||
    event.format !== origin.format ||
    !sameAnswers(event.fieldValues, origin.answers) ||
    !sameAudience(audience, origin.audience)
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

type Answer = { fieldId: number; value: string; memberId: number | null }

/** Whether an event answers its questions exactly as its repetition does: the same answers, and none of its own. */
function sameAnswers(held: Answer[], repetition: Answer[]): boolean {
  const byField = new Map(held.map(answer => [answer.fieldId, answer]))
  return (
    repetition.every(answer => {
      const own = byField.get(answer.fieldId)
      return own != null && own.value === answer.value && own.memberId === answer.memberId
    }) && held.every(answer => repetition.some(each => each.fieldId === answer.fieldId))
  )
}
