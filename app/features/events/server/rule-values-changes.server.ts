import { type HolderColumns, holderColumns, isDutyHeld } from '~/features/events/model/duty-holder'
import {
  answersOn,
  assigneesOn,
  holderOfColumns,
  holdersOf,
  type RuleAnswer,
  type RuleAnswers,
  type RuleAssignees,
  type RuleHolder,
  sameHolder,
} from '~/features/events/model/rule-values'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import { NO_HOLDER_KINDS } from '~/features/events/server/duty-holder-kinds.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import { refreshEventsConflicts } from '~/features/events/server/refresh-conflict-flags.server'
import { isGiveable, knownHolders, publishFilledSchedules } from '~/features/events/server/rule-values.server'
import { asSystemContent } from '~/features/events/server/system-content.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// What a change of a repetition's values does to its coming events. One planner decides, for each event and value, whether
// the list changes it: changeRepetition applies the plan to the events that follow, and listChangeCounts counts the same
// plan read-only, so the dialog's counts cannot disagree with the write.

/** An event the planner looks at: the day it stood for before, the day it stands for now, and whether the list reaches it. */
export interface PlanEvent {
  id: number
  /** Its occurrence day before the change: its values before are read there. */
  oldDay: string
  /** The day it stands for after the change: its values after are read there. */
  day: string
  /** Nobody touched it: its job-given values are the repetition's, and an empty value is the job's. */
  untouched: boolean
  /** The list reaches it (it follows the change). An event it does not reach keeps its values: it is only counted. */
  given: boolean
}

/** One answer of one event that differs under the list, with what the write does to it. */
export interface PlannedAnswer {
  eventId: number
  fieldId: number
  /** Whether the event's own value is replaced (only for an event the list reaches). */
  replace: boolean
  /** Its own row to take away when replaced. */
  ownId: number | null
  /** What it holds afterwards when replaced; null for none. */
  next: RuleAnswer | null
}

/** One duty of one event that differs under the list, with what the write does to it. */
export interface PlannedDuty {
  eventId: number
  slotId: number
  replace: boolean
  /** The slot's holder columns as read, the guard of the write. */
  held: HolderColumns
  /** The holder it takes when replaced (null for nobody). */
  next: RuleHolder | null
}

export interface ValuePlan {
  answers: PlannedAnswer[]
  duties: PlannedDuty[]
}

/** Each event the list changes, and each it leaves with its own value, counted once. */
export function countValuePlan(plan: ValuePlan, events: PlanEvent[]): { changes: number; keeps: number } {
  const changed = new Set<number>()
  const kept = new Set<number>()
  for (const each of [...plan.answers, ...plan.duties]) {
    if (each.replace) changed.add(each.eventId)
    else kept.add(each.eventId)
  }
  const reached = new Set(events.filter(event => event.given).map(event => event.id))
  const changes = [...changed].filter(id => reached.has(id)).length
  const keeps = [...kept].filter(id => !changed.has(id)).length
  return { changes, keeps }
}

/** A following event after a change: what the job would hold, and its dates, for the write. */
export interface FollowingEvent {
  id: number
  startDate: Date
  endDate: Date
  /** The day it stood for before the change (its occurrence day). */
  oldDay: string
  /** The day it stands for after the change. */
  day: string
  /** Its day or hours changed. */
  moves: boolean
  /** As the job made it: what it lacks is nobody's choice, and its schedules are published as the job would. */
  untouched: boolean
}

const sameAnswer = (a: RuleAnswer | null | undefined, b: RuleAnswer | null | undefined) =>
  a?.value === b?.value && a?.memberId === b?.memberId

const keysOf = (...records: object[]) => [...new Set(records.flatMap(record => Object.keys(record).map(Number)))]

/**
 * Plans what the list does to each event: an answer or a duty that differs before and after, and whether the event's
 * own value is replaced. A value the event holds of its own stays unless it still holds the repetition's old one (or,
 * untouched, none): a duty whose holder is gone or changed by hand keeps it. Only events the list reaches are replaced;
 * the others are planned to be counted. Reads only.
 */
export async function planValueChanges(
  db: TransactionClient,
  events: PlanEvent[],
  change: {
    answers: { before: RuleAnswers; after: RuleAnswers }
    assignees: { before: RuleAssignees; after: RuleAssignees }
  },
  congregationId: number,
): Promise<ValuePlan> {
  const answers = await planAnswers(db, events, change.answers, congregationId)
  const duties = await planDuties(db, events, change.assignees, congregationId)
  return { answers, duties }
}

async function planAnswers(
  db: TransactionClient,
  events: PlanEvent[],
  { before, after }: { before: RuleAnswers; after: RuleAnswers },
  congregationId: number,
): Promise<PlannedAnswer[]> {
  const asked = keysOf(before, after)
  if (asked.length === 0 || events.length === 0) return []
  const held = new Map(
    (
      await db.eventFieldValue.findMany({
        where: { eventId: { in: events.map(event => event.id) }, fieldId: { in: asked }, congregationId },
        select: { id: true, eventId: true, fieldId: true, value: true, memberId: true },
      })
    ).map(value => [`${value.eventId}:${value.fieldId}`, value]),
  )
  const planned: PlannedAnswer[] = []
  for (const event of events) {
    const old = answersOn(before, event.oldDay)
    const now = answersOn(after, event.day)
    for (const fieldId of asked) {
      const own = held.get(`${event.id}:${fieldId}`)
      if (!event.given) {
        // Kept, not replaced: counted when what it holds differs from the list.
        if (own != null && !sameAnswer(own, now[fieldId])) {
          planned.push({ eventId: event.id, fieldId, replace: false, ownId: null, next: null })
        }
        continue
      }
      if (sameAnswer(old[fieldId], now[fieldId])) continue
      const replace = sameAnswer(own, old[fieldId]) || (event.untouched && own == null)
      planned.push({
        eventId: event.id,
        fieldId,
        replace,
        ownId: replace ? (own?.id ?? null) : null,
        next: replace ? (now[fieldId] ?? null) : null,
      })
    }
  }
  return planned
}

async function planDuties(
  db: TransactionClient,
  events: PlanEvent[],
  { before, after }: { before: RuleAssignees; after: RuleAssignees },
  congregationId: number,
): Promise<PlannedDuty[]> {
  const named = keysOf(before, after)
  if (named.length === 0 || events.length === 0) return []
  // One query at a time: the transaction client runs one query at a time.
  const slots = await db.item.findMany({
    where: {
      eventId: { in: events.map(event => event.id) },
      congregationId,
      templateItemId: { in: named },
      ...SERVICE_ITEMS,
    },
    select: {
      id: true,
      eventId: true,
      templateItemId: true,
      assigneeId: true,
      assigneeGroupId: true,
      assigneeText: true,
      templateItem: { select: { allowsGroup: true, allowsText: true } },
    },
  })
  const known = await knownHolders(db, holdersOf(after), congregationId)
  const byEvent = new Map(events.map(event => [event.id, event]))
  const planned: PlannedDuty[] = []
  for (const slot of slots) {
    const event = byEvent.get(slot.eventId)
    if (event == null || slot.templateItemId == null) continue
    const was = assigneesOn(before, event.oldDay)[slot.templateItemId]
    const next = assigneesOn(after, event.day)[slot.templateItemId]
    const held = holderOfColumns(slot)
    const columns = {
      assigneeId: slot.assigneeId,
      assigneeGroupId: slot.assigneeGroupId,
      assigneeText: slot.assigneeText,
    }
    if (!event.given) {
      if (held != null && !sameHolder(held, next)) {
        planned.push({ eventId: event.id, slotId: slot.id, replace: false, held: columns, next: null })
      }
      continue
    }
    if (sameHolder(was, next)) continue
    const lacking = held == null && event.untouched
    if (!lacking && !sameHolder(held, was)) {
      planned.push({ eventId: event.id, slotId: slot.id, replace: false, held: columns, next: null })
      continue
    }
    const kinds = slot.templateItem ?? NO_HOLDER_KINDS
    const holder = next != null && isGiveable(next, kinds, known) ? next : null
    planned.push({ eventId: event.id, slotId: slot.id, replace: true, held: columns, next: holder })
  }
  return planned
}

/**
 * Gives the events following a repetition's change its new answers and people, as the system, so the untouched stay so:
 * the planned replacements are written, and the events' conflict marks and untouched schedules settle as the job would.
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
  const planEvents = events.map(event => ({ ...event, given: true }))
  await asSystemContent(db, async () => {
    const plan = await planValueChanges(db, planEvents, change, congregationId)
    await applyValuePlan(db, plan, congregationId)
    const given = new Set(plan.duties.filter(each => each.replace).map(each => each.eventId))
    await refreshEventsConflicts(
      db,
      events.filter(event => event.moves || given.has(event.id)).map(event => event.id),
      congregationId,
    )
  })
  for (const event of events) {
    if (event.untouched) await settleFilledSchedules(db, event.id, change.assignees, event.day, congregationId)
  }
}

/** Writes the planned replacements: answers taken away, then given; duties given where still held as planned. */
async function applyValuePlan(db: TransactionClient, plan: ValuePlan, congregationId: number): Promise<void> {
  const replaced = plan.answers.filter(each => each.replace)
  const old = replaced.flatMap(each => (each.ownId == null ? [] : [each.ownId]))
  if (old.length > 0) await db.eventFieldValue.deleteMany({ where: { id: { in: old }, congregationId } })
  const data = replaced.flatMap(each =>
    each.next == null
      ? []
      : [
          {
            eventId: each.eventId,
            fieldId: each.fieldId,
            value: each.next.value,
            memberId: each.next.memberId,
            congregationId,
          },
        ],
  )
  if (data.length > 0) await db.eventFieldValue.createMany({ data })
  for (const each of plan.duties) {
    if (!each.replace) continue
    // Where it still holds what it did: a group or a text given meanwhile is not overwritten.
    await db.item.updateMany({
      where: { id: each.slotId, congregationId, ...each.held },
      data: { ...holderColumns(each.next ?? { kind: 'none' }), hasConflict: false },
    })
  }
}

/**
 * Publishes or withdraws an untouched event's duties schedules as the job would make them now: published when the
 * repetition fills them entirely, none in conflict; a draft when a duty it named is open or in conflict.
 */
async function settleFilledSchedules(
  db: TransactionClient,
  eventId: number,
  { before, after }: { before: RuleAssignees; after: RuleAssignees },
  day: string,
  congregationId: number,
) {
  const named = keysOf(before, after)
  if (named.length === 0) return
  await publishFilledSchedules(db, eventId, assigneesOn(after, day), congregationId)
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
}
