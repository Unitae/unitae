import { changeStart, planRepetitionChange } from '~/features/events/model/repetition-change'
import {
  type RuleAnswers,
  type RuleAssignees,
  readRuleAnswers,
  readRuleAssignees,
} from '~/features/events/model/rule-values'
import { comingEvents } from '~/features/events/server/repetition-events.queries'
import { keptValues } from '~/features/events/server/repetition-writes.server'
import { countValuePlan, type PlanEvent, planValueChanges } from '~/features/events/server/rule-values-changes.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf } from '~/shared/utils/calendar-day'

/** What the change dialog shows of a changed list: the events it takes, and those keeping their own value. */
export interface ListChangeCounts {
  changes: number
  keeps: number
}

/** The list as the form posts it, from a day on. The rhythm is the repetition's own: the dialog changes only the values. */
export interface ListChangeInput {
  from: string
  movePrepared: boolean
  fieldValues: RuleAnswers
  assignees: RuleAssignees
}

/**
 * How many coming events a changed list would reach from `from`, and how many keep a value of their own, read on the same
 * plan changeRepetition applies (rule-values-changes.server.ts). Null when the change would be refused (a day gone by, the
 * repetition ended). Writes nothing.
 */
export async function listChangeCounts(
  db: TransactionClient,
  ruleId: number,
  input: ListChangeInput,
  { congregationId, timeZone, now }: { congregationId: number; timeZone: string; now: Date },
): Promise<ListChangeCounts | null> {
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId },
    select: {
      eventKindId: true,
      weekDay: true,
      startTime: true,
      endTime: true,
      validFrom: true,
      validUntil: true,
      generatedUntil: true,
      name: true,
      format: true,
      fieldValues: true,
      assignees: true,
      eventKind: { select: { wholeDays: true, durationDays: true } },
    },
  })
  if (rule == null) return null
  const today = dayOf(now, timeZone)
  if (rule.validUntil != null && rule.validUntil < today) return null
  if (input.from < today) return null
  const { from } = changeStart(rule, input.from, rule.weekDay)
  if (rule.validUntil != null && from > rule.validUntil) return null
  const { events, taken } = await comingEvents(db, rule.eventKindId, ruleId, from, { congregationId, timeZone })
  const terms = { weekDay: rule.weekDay, startTime: rule.startTime, endTime: rule.endTime }
  const planned = planRepetitionChange({
    events,
    taken,
    kind: rule.eventKind,
    after: terms,
    end: rule.validUntil,
    movePrepared: input.movePrepared,
    timeZone,
    now,
  })
  const outcomes = new Map(planned.map(each => [each.id, each]))
  const planEvents: PlanEvent[] = []
  for (const event of events) {
    const outcome = outcomes.get(event.id)
    if (outcome == null || outcome.outcome === 'dropped') continue
    const given = outcome.outcome === 'follows'
    planEvents.push({
      id: event.id,
      oldDay: event.occurrenceDay,
      day: given ? outcome.day : event.occurrenceDay,
      untouched: event.state === 'untouched',
      given,
    })
  }
  // The values the write stores: the kept ones, carrying the swaps of a list that did not change.
  const kept = await keptValues(
    db,
    rule.eventKindId,
    { name: rule.name, format: rule.format, fieldValues: input.fieldValues, assignees: input.assignees },
    congregationId,
    rule,
  )
  const change = {
    answers: { before: readRuleAnswers(rule.fieldValues), after: readRuleAnswers(kept.fieldValues) },
    assignees: { before: readRuleAssignees(rule.assignees), after: readRuleAssignees(kept.assignees) },
  }
  const plan = await planValueChanges(db, planEvents, change, congregationId)
  return countValuePlan(plan, planEvents)
}
