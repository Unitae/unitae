import { holderColumns, OPEN_DUTY } from '~/features/events/model/duty-holder'
import {
  answersIn,
  answersOn,
  assigneesOn,
  holderOfColumns,
  holdersOf,
  isHolderAllowed,
  personOf,
  type ResolvedAssignees,
  type RuleAnswers,
  type RuleHolder,
  readRuleAnswers,
  readRuleAssignees,
  sameHolder,
} from '~/features/events/model/rule-values'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import { NO_HOLDER_KINDS } from '~/features/events/server/duty-holder-kinds.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import { refreshConflictFlags } from '~/features/events/server/refresh-conflict-flags.server'
import { asSystemContent } from '~/features/events/server/system-content.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Writes a repetition's answers onto events it just created, as the system (asSystemContent): they stay
 * untouched. A question its kind no longer has, or a person no longer in the congregation, is left out, and an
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
  const answers: RuleAnswers = readRuleAnswers(rule.fieldValues)
  const asked = Object.keys(answers).map(Number)
  if (asked.length === 0) return
  // One query at a time: the transaction client runs one query at a time.
  const fields = await db.eventKindField.findMany({
    where: { eventKindId: rule.eventKindId, congregationId, id: { in: asked } },
    select: { id: true },
  })
  const days = await db.event.findMany({
    where: { id: { in: eventIds }, congregationId },
    select: { id: true, occurrenceDay: true },
  })
  const members = await db.member.findMany({
    where: {
      congregationId,
      id: { in: answersIn(answers).flatMap(answer => (answer.memberId == null ? [] : [answer.memberId])) },
    },
    select: { id: true },
  })
  const held = await db.eventFieldValue.findMany({
    where: { eventId: { in: eventIds }, congregationId },
    select: { eventId: true, fieldId: true },
  })
  const known = new Set(members.map(member => member.id))
  const taken = new Set(held.map(value => `${value.eventId}:${value.fieldId}`))
  const data = days.flatMap(({ id: eventId, occurrenceDay }) => {
    // A rotation gives each event the turn of its own week; an event with no day takes no turn.
    const resolved = occurrenceDay == null ? {} : answersOn(answers, occurrenceDay)
    return fields.flatMap(field => {
      const answer = resolved[field.id]
      if (answer == null || taken.has(`${eventId}:${field.id}`)) return []
      if (answer.memberId != null && !known.has(answer.memberId)) return []
      return [{ eventId, fieldId: field.id, value: answer.value, memberId: answer.memberId, congregationId }]
    })
  })
  if (data.length === 0) return
  await asSystemContent(db, () => db.eventFieldValue.createMany({ data }))
}

/**
 * Gives an event's in-form duties the holders its repetition names, as the system: each still-open slot made from a
 * template item the repetition names, with a holder still there (a person in the congregation and not gone, a group
 * of it) that the template item allows (a person always; a group or a text where it allows one). Their conflict marks
 * are then read again. A duties schedule every slot of which holds the repetition's holder, none in conflict (an
 * absence that day), starts published, and its people are told as a publication tells them (the caller's, from the
 * schedules answered); any other stays a draft. An event no repetition holds is left alone.
 */
export async function giveRuleAssignees(
  db: TransactionClient,
  eventId: number,
  congregationId: number,
): Promise<number[]> {
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId },
    select: {
      startDate: true,
      endDate: true,
      occurrenceDay: true,
      recurrenceRule: { select: { assignees: true } },
    },
  })
  if (event?.recurrenceRule == null || event.occurrenceDay == null) return []
  const stored = readRuleAssignees(event.recurrenceRule.assignees)
  const named = Object.keys(stored).map(Number)
  if (named.length === 0) return []
  // The holders of this event's day: a rotation gives its turn of the week. Every turn is known, not only this one.
  const assignees = assigneesOn(stored, event.occurrenceDay)
  const known = await knownHolders(db, holdersOf(stored), congregationId)
  const slots = await db.item.findMany({
    // A duty a group or a text holds is not open either: it stays theirs.
    where: { eventId, congregationId, templateItemId: { in: named }, ...OPEN_DUTY, ...SERVICE_ITEMS },
    select: {
      id: true,
      templateItemId: true,
      templateItem: { select: { allowsGroup: true, allowsText: true } },
    },
  })
  const given = slots.flatMap(slot => {
    const holder = slot.templateItemId == null ? undefined : assignees[slot.templateItemId]
    if (holder == null || !isGiveable(holder, slot.templateItem ?? NO_HOLDER_KINDS, known)) return []
    return [{ id: slot.id, holder }]
  })
  if (given.length === 0) return []
  await asSystemContent(db, async () => {
    for (const slot of given) {
      await db.item.update({
        where: { id_congregationId: { id: slot.id, congregationId } },
        data: holderColumns(slot.holder),
      })
    }
    const people = new Set(given.flatMap(slot => personOf(slot.holder) ?? []))
    for (const memberId of people) {
      await refreshConflictFlags(db, memberId, event.startDate, event.endDate, congregationId)
    }
  })
  return publishFilledSchedules(db, eventId, assignees, congregationId)
}

/** The people (still in the congregation) and groups among some holders, that exist in the congregation now. */
export async function knownHolders(
  db: TransactionClient,
  holders: RuleHolder[],
  congregationId: number,
): Promise<{ people: Set<number>; groups: Set<number> }> {
  const personIds = holders.flatMap(holder => (holder.kind === 'person' ? [holder.id] : []))
  const groupIds = holders.flatMap(holder => (holder.kind === 'group' ? [holder.id] : []))
  // One query at a time: the transaction client runs one query at a time.
  const members = await db.member.findMany({
    where: { congregationId, leftAt: null, id: { in: personIds } },
    select: { id: true },
  })
  const groups = await db.publisherGroup.findMany({
    where: { congregationId, id: { in: groupIds } },
    select: { id: true },
  })
  return { people: new Set(members.map(member => member.id)), groups: new Set(groups.map(group => group.id)) }
}

/** Whether a duty may take a holder now: its template item allows the kind, and the person or group still exists. */
export function isGiveable(
  holder: RuleHolder,
  kinds: { allowsGroup: boolean; allowsText: boolean },
  known: { people: Set<number>; groups: Set<number> },
): boolean {
  if (!isHolderAllowed(holder, kinds)) return false
  if (holder.kind === 'person') return known.people.has(holder.id)
  return holder.kind === 'group' ? known.groups.has(holder.id) : true
}

/**
 * Publishes, as the system, each draft duties schedule of the event its repetition fills entirely: every slot holds the
 * holder the repetition names for it, none in conflict. Answers the ids published.
 */
export async function publishFilledSchedules(
  db: TransactionClient,
  eventId: number,
  assignees: ResolvedAssignees,
  congregationId: number,
): Promise<number[]> {
  const schedules = await db.schedule.findMany({
    where: { eventId, congregationId, status: ScheduleStatus.Draft, items: { some: {} } },
    select: {
      id: true,
      items: {
        select: {
          templateItemId: true,
          assigneeId: true,
          assigneeGroupId: true,
          assigneeText: true,
          hasConflict: true,
        },
      },
    },
  })
  const filled = schedules.filter(schedule =>
    schedule.items.every(item => {
      const named = item.templateItemId == null ? undefined : assignees[item.templateItemId]
      return named != null && sameHolder(holderOfColumns(item), named) && !item.hasConflict
    }),
  )
  if (filled.length === 0) return []
  await asSystemContent(db, () =>
    db.schedule.updateMany({
      where: { id: { in: filled.map(schedule => schedule.id) }, congregationId },
      data: { status: ScheduleStatus.Published },
    }),
  )
  return filled.map(schedule => schedule.id)
}
