import { isDutyHeld, OPEN_DUTY } from '~/features/events/model/duty-holder'
import {
  type RuleAnswer,
  type RuleAnswers,
  type RuleAssignees,
  readRuleAnswers,
  readRuleAssignees,
} from '~/features/events/model/rule-values'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import { refreshConflictFlags, refreshEventsConflicts } from '~/features/events/server/refresh-conflict-flags.server'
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
 * day), starts published (D68), and its people are told as a publication tells them (the caller's, from the schedules
 * answered); any other stays a draft. An event no repetition holds is left alone.
 */
export async function giveRuleAssignees(
  db: TransactionClient,
  eventId: number,
  congregationId: number,
): Promise<number[]> {
  const event = await db.event.findFirst({
    where: { id: eventId, congregationId },
    select: { startDate: true, endDate: true, recurrenceRule: { select: { assignees: true } } },
  })
  if (event?.recurrenceRule == null) return []
  const assignees = readRuleAssignees(event.recurrenceRule.assignees)
  const named = Object.keys(assignees).map(Number)
  if (named.length === 0) return []
  const known = new Set(
    (
      await db.member.findMany({
        where: { congregationId, leftAt: null, id: { in: Object.values(assignees) } },
        select: { id: true },
      })
    ).map(member => member.id),
  )
  const slots = await db.item.findMany({
    // A duty a group or a text holds is not open either (D13): it stays theirs.
    where: { eventId, congregationId, templateItemId: { in: named }, ...OPEN_DUTY, ...SERVICE_ITEMS },
    select: { id: true, templateItemId: true },
  })
  const given = slots.flatMap(slot => {
    const memberId = slot.templateItemId == null ? undefined : assignees[slot.templateItemId]
    return memberId != null && known.has(memberId) ? [{ id: slot.id, memberId }] : []
  })
  if (given.length === 0) return []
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
  return publishFilledSchedules(db, eventId, assignees, congregationId)
}

/** Publishes, as the system, each draft duties schedule of the event its repetition fills entirely; answers them. */
async function publishFilledSchedules(
  db: TransactionClient,
  eventId: number,
  assignees: Record<number, number>,
  congregationId: number,
): Promise<number[]> {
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
  if (filled.length === 0) return []
  await asSystemContent(db, () =>
    db.schedule.updateMany({
      where: { id: { in: filled.map(schedule => schedule.id) }, congregationId },
      data: { status: ScheduleStatus.Published },
    }),
  )
  await settleEventStatus(db, [eventId], congregationId)
  return filled.map(schedule => schedule.id)
}

/** An event following its repetition's change, at its new dates. */
interface FollowingEvent {
  id: number
  startDate: Date
  endDate: Date
  /** Its day or hours changed. */
  moves: boolean
  /** As the job made it: what it lacks is nobody's choice, and its schedules are published as the job would (D68). */
  untouched: boolean
}

/**
 * Gives the events following a repetition's change its new answers and people (spec D55, §5.6), as the system, so the
 * untouched stay so. A value an event holds of its own stays: only one still the repetition's old one is replaced, or
 * taken away when the repetition no longer has any; on an untouched event, one it lacks too, left open by the job (its
 * person had left) and by nobody's choice. The conflict marks of everyone on an event that moved, or given a duty, are
 * read again on its day, and an untouched event's duties schedules are published or not as the job would make them now.
 */
export async function giveChangedValues(
  db: TransactionClient,
  events: FollowingEvent[],
  change: {
    answers: { before: RuleAnswers; after: RuleAnswers }
    assignees: { before: RuleAssignees; after: RuleAssignees }
  },
  congregationId: number,
): Promise<void> {
  if (events.length === 0) return
  await asSystemContent(db, async () => {
    await changeAnswers(db, events, change.answers, congregationId)
    const given = await changeAssignees(db, events, change.assignees, congregationId)
    await refreshEventsConflicts(
      db,
      events.filter(event => event.moves || given.has(event.id)).map(event => event.id),
      congregationId,
    )
  })
  for (const event of events) {
    if (event.untouched) await settleFilledSchedules(db, event.id, change.assignees, congregationId)
  }
}

const sameAnswer = (a: RuleAnswer | undefined, b: RuleAnswer | undefined) =>
  a?.value === b?.value && a?.memberId === b?.memberId

const keysOf = (...records: object[]) => [...new Set(records.flatMap(record => Object.keys(record).map(Number)))]

async function changeAnswers(
  db: TransactionClient,
  events: FollowingEvent[],
  { before, after }: { before: RuleAnswers; after: RuleAnswers },
  congregationId: number,
) {
  const asked = keysOf(before, after).filter(fieldId => !sameAnswer(before[fieldId], after[fieldId]))
  if (asked.length === 0) return
  const held = new Map(
    (
      await db.eventFieldValue.findMany({
        where: { eventId: { in: events.map(event => event.id) }, fieldId: { in: asked }, congregationId },
        select: { id: true, eventId: true, fieldId: true, value: true, memberId: true },
      })
    ).map(value => [`${value.eventId}:${value.fieldId}`, value]),
  )
  const replaced = events.flatMap(event =>
    asked.flatMap(fieldId => {
      const own = held.get(`${event.id}:${fieldId}`)
      const asBefore = sameAnswer(own, before[fieldId]) || (event.untouched && own == null)
      return asBefore ? [{ eventId: event.id, fieldId, id: own?.id }] : []
    }),
  )
  const old = replaced.flatMap(each => (each.id == null ? [] : [each.id]))
  if (old.length > 0) await db.eventFieldValue.deleteMany({ where: { id: { in: old }, congregationId } })
  const data = replaced.flatMap(({ eventId, fieldId }) => {
    const answer = after[fieldId]
    return answer == null ? [] : [{ eventId, fieldId, value: answer.value, memberId: answer.memberId, congregationId }]
  })
  if (data.length > 0) await db.eventFieldValue.createMany({ data })
}

/** The events a duty of which changed hands. */
async function changeAssignees(
  db: TransactionClient,
  events: FollowingEvent[],
  { before, after }: { before: RuleAssignees; after: RuleAssignees },
  congregationId: number,
): Promise<Set<number>> {
  const named = keysOf(before, after).filter(dutyId => before[dutyId] !== after[dutyId])
  if (named.length === 0) return new Set()
  const [slots, members] = await Promise.all([
    db.item.findMany({
      where: {
        eventId: { in: events.map(event => event.id) },
        congregationId,
        templateItemId: { in: named },
        // A group or a text someone gave it is the event's own.
        assigneeGroupId: null,
        assigneeText: null,
        ...SERVICE_ITEMS,
      },
      select: { id: true, eventId: true, templateItemId: true, assigneeId: true },
    }),
    db.member.findMany({
      where: { congregationId, leftAt: null, id: { in: Object.values(after) } },
      select: { id: true },
    }),
  ])
  const known = new Set(members.map(member => member.id))
  const untouched = new Set(events.filter(event => event.untouched).map(event => event.id))
  const given = new Set<number>()
  for (const slot of slots) {
    if (slot.templateItemId == null) continue
    const lacking = slot.assigneeId == null && untouched.has(slot.eventId)
    if (!lacking && slot.assigneeId !== (before[slot.templateItemId] ?? null)) continue
    const person = after[slot.templateItemId]
    // Where it stays a person's or nobody's: a group or a text given meanwhile stays.
    await db.item.updateMany({
      where: { id: slot.id, congregationId, assigneeGroupId: null, assigneeText: null },
      data: { assigneeId: person != null && known.has(person) ? person : null, hasConflict: false },
    })
    given.add(slot.eventId)
  }
  return given
}

/**
 * Publishes or withdraws an untouched event's duties schedules as the job would make them now: published when the
 * repetition fills them entirely, none in conflict (D68); a draft when a duty it named is open or in conflict (D72).
 */
async function settleFilledSchedules(
  db: TransactionClient,
  eventId: number,
  { before, after }: { before: RuleAssignees; after: RuleAssignees },
  congregationId: number,
) {
  const named = keysOf(before, after)
  if (named.length === 0) return
  await publishFilledSchedules(db, eventId, after, congregationId)
  const published = await db.schedule.findMany({
    where: {
      eventId,
      congregationId,
      status: ScheduleStatus.Published,
      items: { some: { templateItemId: { in: named } } },
    },
    select: {
      id: true,
      items: { select: { assigneeId: true, assigneeGroupId: true, assigneeText: true, hasConflict: true } },
    },
  })
  const open = published.filter(schedule => schedule.items.some(item => !isDutyHeld(item) || item.hasConflict))
  if (open.length === 0) return
  await asSystemContent(db, () =>
    db.schedule.updateMany({
      where: { id: { in: open.map(schedule => schedule.id) }, congregationId },
      data: { status: ScheduleStatus.Draft },
    }),
  )
  await settleEventStatus(db, [eventId], congregationId)
}
