import type { HolderColumns } from '~/features/events/model/duty-holder'
import type { ComingEvent, PlannedEvent } from '~/features/events/model/repetition-change'
import { type RuleAnswer, type RuleHolder, sameHolder } from '~/features/events/model/rule-values'

// What a change of a repetition's values does to each event it reaches: which answers and duties an event keeps as its
// own, and which it takes from the list. Pure: the server file reads the events' rows and writes what is decided here.

/** An event the value plan looks at: the day it stood for before, the day it stands for now, and whether the list reaches it. */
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

/** What the planner decides for one answer or duty: nothing differs, it differs and is kept, or it is replaced. */
export type ValueDecision = 'none' | 'kept' | 'replaced'

/** An answer as the event holds it, its own row's id aside. */
type HeldAnswer = Pick<RuleAnswer, 'value' | 'memberId'>

export const sameAnswer = (a: HeldAnswer | null | undefined, b: HeldAnswer | null | undefined): boolean =>
  a?.value === b?.value && a?.memberId === b?.memberId

/**
 * An answer the list changes for one event. An event the list does not reach is counted only: it is kept when what it holds
 * differs from the list. An event it reaches takes the new answer when it still holds the old one (or, untouched, none);
 * otherwise the change is kept as a difference the dialog counts.
 */
export function decideAnswer(input: {
  given: boolean
  untouched: boolean
  /** The answer the list gave before, on the day the event stood for. */
  old: HeldAnswer | null | undefined
  /** The answer the list gives now, on the day it stands for. */
  now: HeldAnswer | null | undefined
  /** The event's own row, if it holds one. */
  own: HeldAnswer | null | undefined
}): ValueDecision {
  if (!input.given) return input.own != null && !sameAnswer(input.own, input.now) ? 'kept' : 'none'
  if (sameAnswer(input.old, input.now)) return 'none'
  const replace = sameAnswer(input.own, input.old) || (input.untouched && input.own == null)
  return replace ? 'replaced' : 'kept'
}

/**
 * A duty the list changes for one event. Same rule as an answer, read on the holder: a duty whose holder is gone or changed by
 * hand keeps it, and an untouched event with no holder takes the new one.
 */
export function decideDuty(input: {
  given: boolean
  untouched: boolean
  /** The holder the list gave before, on the day the event stood for. */
  was: RuleHolder | null | undefined
  /** The holder the list gives now, on the day the event stands for. */
  next: RuleHolder | null | undefined
  /** The holder the slot holds now. */
  held: RuleHolder | null | undefined
}): ValueDecision {
  if (!input.given) return input.held != null && !sameHolder(input.held, input.next) ? 'kept' : 'none'
  if (sameHolder(input.was, input.next)) return 'none'
  const lacking = input.held == null && input.untouched
  return !lacking && !sameHolder(input.held, input.was) ? 'kept' : 'replaced'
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

/**
 * The events the planner looks at for a change of values: each coming event that is not dropped, given the list when it
 * follows the change (and standing for the day the plan gives it), otherwise only counted on its own day.
 */
export function reachedEvents(planned: PlannedEvent[], events: ComingEvent[]): PlanEvent[] {
  const outcomes = new Map(planned.map(each => [each.id, each]))
  const reached: PlanEvent[] = []
  for (const event of events) {
    const outcome = outcomes.get(event.id)
    if (outcome == null || outcome.outcome === 'dropped') continue
    const given = outcome.outcome === 'follows'
    reached.push({
      id: event.id,
      oldDay: event.occurrenceDay,
      day: given ? outcome.day : event.occurrenceDay,
      untouched: event.state === 'untouched',
      given,
    })
  }
  return reached
}

/** The keys of every record given, each once. */
export const keysOf = (...records: object[]): number[] => [
  ...new Set(records.flatMap(record => Object.keys(record).map(Number))),
]
