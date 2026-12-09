import { type AudienceRefusal, FOR_EVERYONE, sameAudience } from '~/features/events/model/audience'
import { holderColumns } from '~/features/events/model/duty-holder'
import { holderOfColumns, type RuleHolder, sameHolder } from '~/features/events/model/rule-values'
import { auditHolderChanges, dutyHolderOf, type Holder } from '~/features/events/server/assignment-audit.server'
import { NO_HOLDER_KINDS } from '~/features/events/server/duty-holder-kinds.server'
import { audienceOf, setEventAudience } from '~/features/events/server/event-audience.server'
import { repetitionOriginOf } from '~/features/events/server/event-own-values.queries'
import { dutySubject } from '~/features/events/server/event-service-assignments.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import { refreshConflictFlags } from '~/features/events/server/refresh-conflict-flags.server'
import { isGiveable, knownHolders } from '~/features/events/server/rule-values.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * What « revenir à … » puts back: the event's name, its day and hours, who it is for, its format, its answer to one
 * question, or who holds one of its in-form duties (by template item id).
 */
export type RevertTarget = 'name' | 'when' | 'audience' | 'format' | { fieldId: number } | { dutyId: number }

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
  } else if (typeof target === 'object' && 'dutyId' in target) {
    await giveRepetitionHolder(
      db,
      eventId,
      origin.assignees[target.dutyId] ?? null,
      target.dutyId,
      congregationId,
      ctx.actorId,
    )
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
  const items = await db.item.findMany({
    where: { eventId, congregationId, templateItemId: { not: null }, ...SERVICE_ITEMS },
    select: { templateItemId: true, assigneeId: true, assigneeGroupId: true, assigneeText: true },
  })
  const audience = (await audienceOf(db, { eventId }, congregationId)) ?? FOR_EVERYONE
  const sameDuties = items.every(item => sameHolder(holderOfColumns(item), origin.assignees[item.templateItemId ?? -1]))
  const own =
    event.name !== origin.name ||
    event.startDate.getTime() !== origin.startDate.getTime() ||
    event.endDate.getTime() !== origin.endDate.getTime() ||
    event.format !== origin.format ||
    !sameAnswers(event.fieldValues, origin.answers) ||
    !sameDuties ||
    !sameAudience(audience, origin.audience)
  await db.event.update({ where, data: { changedOnce: own } })
  audit({
    action: AuditAction.EventUpdated,
    congregationId,
    actorId: ctx.actorId,
    entityType: 'Event',
    entityId: eventId,
    metadata: { fields: [revertedField(target)], revertedTo: 'repetition' },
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

/** The name a change is journaled under: names only, never the values. */
function revertedField(target: RevertTarget): string {
  if (typeof target === 'string') return target
  return 'fieldId' in target ? `field-${target.fieldId}` : `duty-${target.dutyId}`
}

/**
 * Gives one in-form duty of the event the holder its repetition names, or nobody: a person still in the congregation,
 * a group or a text the duty allows. Nothing is given where the repetition names none it can hold.
 */
async function giveRepetitionHolder(
  db: TransactionClient,
  eventId: number,
  holder: RuleHolder | null,
  dutyId: number,
  congregationId: number,
  actorId: number,
): Promise<void> {
  const item = await db.item.findFirst({
    where: { eventId, congregationId, templateItemId: dutyId, ...SERVICE_ITEMS },
    select: {
      id: true,
      name: true,
      eventId: true,
      event: { select: { name: true } },
      assigneeId: true,
      assigneeGroupId: true,
      assigneeText: true,
      templateItem: { select: { allowsGroup: true, allowsText: true } },
    },
  })
  if (item == null) return
  const known = await knownHolders(db, holder == null ? [] : [holder], congregationId)
  const given = holder != null && isGiveable(holder, item.templateItem ?? NO_HOLDER_KINDS, known) ? holder : null
  await db.item.update({
    where: { id_congregationId: { id: item.id, congregationId } },
    data: holderColumns(given ?? { kind: 'none' }),
  })
  // Audited as a holder a person gives or takes off by hand: the same entries, by the person who reverted it.
  await auditHolderChanges(db, dutySubject(item, congregationId, actorId), [
    { before: dutyHolderOf(item), after: holderOf(given) },
  ])
  if (given?.kind === 'person') {
    const event = await db.event.findFirstOrThrow({
      where: { id: eventId, congregationId },
      select: { startDate: true, endDate: true },
    })
    await refreshConflictFlags(db, given.id, event.startDate, event.endDate, congregationId)
  }
}

/** The holder a repetition's value names, as an audit entry names it. */
function holderOf(holder: RuleHolder | null): Holder | null {
  if (holder == null) return null
  if (holder.kind === 'person') return { memberId: holder.id }
  if (holder.kind === 'group') return { groupId: holder.id }
  return { text: holder.text }
}
