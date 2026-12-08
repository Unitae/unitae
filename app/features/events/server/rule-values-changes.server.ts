import { holderColumns, isDutyHeld } from '~/features/events/model/duty-holder'
import {
  answersIn,
  answersOn,
  assigneesOn,
  holderOfColumns,
  holdersOf,
  type RuleAnswer,
  type RuleAnswers,
  type RuleAssignees,
  sameHolder,
} from '~/features/events/model/rule-values'
import { ScheduleStatus } from '~/features/events/model/schedule.type'
import { NO_HOLDER_KINDS } from '~/features/events/server/duty-holder-kinds.server'
import { SERVICE_ITEMS } from '~/features/events/server/item-projection.server'
import { refreshEventsConflicts } from '~/features/events/server/refresh-conflict-flags.server'
import { isGiveable, knownHolders, publishFilledSchedules } from '~/features/events/server/rule-values.server'
import { asSystemContent } from '~/features/events/server/system-content.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// What a change of a repetition does to the events that followed it: the values they still hold of the repetition's
// old ones are replaced by the new, and their duties schedules are published or withdrawn as the job would make them.

/** An event following its repetition's change, at its new dates. */
interface FollowingEvent {
  id: number
  startDate: Date
  endDate: Date
  /** The day it stood for before the change (its occurrence day), read at the old values. */
  oldDay: string
  /** The day it stands for after the change, read at the new values (a rotation's turn of that week). */
  day: string
  /** Its day or hours changed. */
  moves: boolean
  /** As the job made it: what it lacks is nobody's choice, and its schedules are published as the job would. */
  untouched: boolean
}

/**
 * Gives the events following a repetition's change its new answers and people, as the system, so the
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
    if (event.untouched) await settleFilledSchedules(db, event.id, change.assignees, event.day, congregationId)
  }
}

const sameAnswer = (a: RuleAnswer | null | undefined, b: RuleAnswer | null | undefined) =>
  a?.value === b?.value && a?.memberId === b?.memberId

const keysOf = (...records: object[]) => [...new Set(records.flatMap(record => Object.keys(record).map(Number)))]

/**
 * Each event's answers: the one it holds of each question, before or now. An event holding its repetition's old answer
 * (or, untouched, none) takes the new one for its day; one it changed by hand keeps its own.
 */
async function changeAnswers(
  db: TransactionClient,
  events: FollowingEvent[],
  { before, after }: { before: RuleAnswers; after: RuleAnswers },
  congregationId: number,
) {
  const asked = keysOf(before, after)
  if (asked.length === 0) return
  const held = new Map(
    (
      await db.eventFieldValue.findMany({
        where: { eventId: { in: events.map(event => event.id) }, fieldId: { in: asked }, congregationId },
        select: { id: true, eventId: true, fieldId: true, value: true, memberId: true },
      })
    ).map(value => [`${value.eventId}:${value.fieldId}`, value]),
  )
  const replaced: { eventId: number; fieldId: number; id?: number; next: RuleAnswer | undefined }[] = []
  for (const event of events) {
    const old = answersOn(before, event.oldDay)
    const now = answersOn(after, event.day)
    for (const fieldId of asked) {
      if (sameAnswer(old[fieldId], now[fieldId])) continue
      const own = held.get(`${event.id}:${fieldId}`)
      const asBefore = sameAnswer(own, old[fieldId]) || (event.untouched && own == null)
      if (asBefore) replaced.push({ eventId: event.id, fieldId, id: own?.id, next: now[fieldId] })
    }
  }
  const old = replaced.flatMap(each => (each.id == null ? [] : [each.id]))
  if (old.length > 0) await db.eventFieldValue.deleteMany({ where: { id: { in: old }, congregationId } })
  const data = replaced.flatMap(({ eventId, fieldId, next }) =>
    next == null ? [] : [{ eventId, fieldId, value: next.value, memberId: next.memberId, congregationId }],
  )
  if (data.length > 0) await db.eventFieldValue.createMany({ data })
}

/**
 * The events a duty of which changed hands: each duty still holding what the repetition gave it before (or nobody's, on
 * an untouched event that lacks one) takes what it gives now, on its day, when the duty allows it and the holder is
 * still there; a group or a text given by hand stays.
 */
async function changeAssignees(
  db: TransactionClient,
  events: FollowingEvent[],
  { before, after }: { before: RuleAssignees; after: RuleAssignees },
  congregationId: number,
): Promise<Set<number>> {
  const named = keysOf(before, after)
  if (named.length === 0) return new Set()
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
  const given = new Set<number>()
  for (const slot of slots) {
    const event = byEvent.get(slot.eventId)
    if (event == null || slot.templateItemId == null) continue
    const was = assigneesOn(before, event.oldDay)[slot.templateItemId]
    const next = assigneesOn(after, event.day)[slot.templateItemId]
    if (sameHolder(was, next)) continue
    const held = holderOfColumns(slot)
    const lacking = held == null && event.untouched
    if (!lacking && !sameHolder(held, was)) continue
    const kinds = slot.templateItem ?? NO_HOLDER_KINDS
    const holder = next != null && isGiveable(next, kinds, known) ? next : null
    // Where it still holds what it did: a group or a text given meanwhile is not overwritten.
    await db.item.updateMany({
      where: {
        id: slot.id,
        congregationId,
        assigneeId: slot.assigneeId,
        assigneeGroupId: slot.assigneeGroupId,
        assigneeText: slot.assigneeText,
      },
      data: { ...holderColumns(holder ?? { kind: 'none' }), hasConflict: false },
    })
    given.add(slot.eventId)
  }
  return given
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
