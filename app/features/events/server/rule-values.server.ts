import { readRuleAnswers, readRuleAssignees } from '~/features/events/model/rule-values'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import { refreshConflictFlags } from '~/features/events/server/refresh-conflict-flags.server'
import { settleEventStatus } from '~/features/events/server/settle-event-status.server'
import { asSystemContent } from '~/features/events/server/system-content.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Writes a repetition's answers onto events it just created (spec D55), as the system (asSystemContent): they stay
 * untouched (§5.1a). A question its kind no longer has, or a person no longer in the congregation, is left out, and an
 * event already holding an answer to a question keeps it.
 */
export async function giveRuleAnswers(
  db: TransactionClient,
  ruleId: number,
  eventIds: number[],
  congregationId: number,
): Promise<void> {
  if (eventIds.length === 0) return
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId },
    select: { eventKindId: true, fieldValues: true },
  })
  if (rule == null) return
  const answers = readRuleAnswers(rule.fieldValues)
  const asked = Object.keys(answers).map(Number)
  if (asked.length === 0) return
  const [fields, members, held] = await Promise.all([
    db.eventKindField.findMany({
      where: { eventKindId: rule.eventKindId, congregationId, id: { in: asked } },
      select: { id: true },
    }),
    db.member.findMany({
      where: {
        congregationId,
        id: { in: Object.values(answers).flatMap(answer => (answer.memberId == null ? [] : [answer.memberId])) },
      },
      select: { id: true },
    }),
    db.eventFieldValue.findMany({
      where: { eventId: { in: eventIds }, congregationId },
      select: { eventId: true, fieldId: true },
    }),
  ])
  const known = new Set(members.map(member => member.id))
  const taken = new Set(held.map(value => `${value.eventId}:${value.fieldId}`))
  const data = eventIds.flatMap(eventId =>
    fields.flatMap(field => {
      const answer = answers[field.id]
      if (answer == null || taken.has(`${eventId}:${field.id}`)) return []
      if (answer.memberId != null && !known.has(answer.memberId)) return []
      return [{ eventId, fieldId: field.id, value: answer.value, memberId: answer.memberId, congregationId }]
    }),
  )
  if (data.length === 0) return
  await asSystemContent(db, () => db.eventFieldValue.createMany({ data }))
}

/**
 * Gives an event's in-form duties the people its repetition names (spec D55, D59), as the system: each still-empty slot
 * made from a template item the repetition names, with a person still in the congregation. Their conflict marks are then
 * read again. A duties schedule every slot of which holds the repetition's person, none in conflict (an absence that
 * day), starts published (D68) and tells nobody (D72: a person is told when the repetition names them); any other stays
 * a draft. An event no repetition holds is left alone.
 */
export async function giveRuleAssignees(db: TransactionClient, eventId: number, congregationId: number): Promise<void> {
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId },
    select: { startDate: true, endDate: true, recurrenceRule: { select: { assignees: true } } },
  })
  if (event?.recurrenceRule == null) return
  const assignees = readRuleAssignees(event.recurrenceRule.assignees)
  const named = Object.keys(assignees).map(Number)
  if (named.length === 0) return
  const known = new Set(
    (
      await db.member.findMany({
        where: { congregationId, leftAt: null, id: { in: Object.values(assignees) } },
        select: { id: true },
      })
    ).map(member => member.id),
  )
  const slots = await db.item.findMany({
    where: { eventId, congregationId, templateItemId: { in: named }, assigneeId: null, ...SERVICE_ITEMS },
    select: { id: true, templateItemId: true },
  })
  const given = slots.flatMap(slot => {
    const memberId = slot.templateItemId == null ? undefined : assignees[slot.templateItemId]
    return memberId != null && known.has(memberId) ? [{ id: slot.id, memberId }] : []
  })
  if (given.length === 0) return
  await asSystemContent(db, async () => {
    for (const slot of given) {
      await db.item.update({
        where: { id_congregationId: { id: slot.id, congregationId } },
        data: { assigneeId: slot.memberId },
      })
    }
    for (const memberId of new Set(given.map(slot => slot.memberId))) {
      await refreshConflictFlags(db, memberId, event.startDate, event.endDate, congregationId)
    }
  })
  await publishFilledSchedules(db, eventId, assignees, congregationId)
}

/** Publishes, as the system and telling nobody, each draft duties schedule of the event its repetition fills entirely. */
async function publishFilledSchedules(
  db: TransactionClient,
  eventId: number,
  assignees: Record<number, number>,
  congregationId: number,
) {
  const schedules = await db.schedule.findMany({
    where: { eventId, congregationId, status: ScheduleStatus.Draft, items: { some: {} } },
    select: {
      id: true,
      items: { select: { templateItemId: true, assigneeId: true, hasConflict: true } },
    },
  })
  const filled = schedules.filter(schedule =>
    schedule.items.every(
      item =>
        item.templateItemId != null &&
        item.assigneeId != null &&
        assignees[item.templateItemId] === item.assigneeId &&
        !item.hasConflict,
    ),
  )
  if (filled.length === 0) return
  await asSystemContent(db, () =>
    db.schedule.updateMany({
      where: { id: { in: filled.map(schedule => schedule.id) }, congregationId },
      data: { status: ScheduleStatus.Published },
    }),
  )
  await settleEventStatus(db, [eventId], congregationId)
}
