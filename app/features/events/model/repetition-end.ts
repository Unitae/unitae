import { daysOnWeekday } from '~/features/events/model/programme-dates'
import type { ComingEvent } from '~/features/events/model/repetition-change'

// « Arrêter… » and « Changer la fin… » (spec D32, D67, D78): one plan for what the dialog says and what the save writes.

/** A repetition of a chain: the one its row names, then the change to come it shows (chainOf). */
export interface ChainRule {
  id: number
  /** 0 = Sunday. */
  weekDay: number
  validFrom: string
  validUntil: string | null
}

/** The last day of a chain: its last repetition's; null while it is open-ended. */
export const endOf = (chain: readonly ChainRule[]): string | null => chain.at(-1)?.validUntil ?? null

export interface ChainEnd {
  /** Ending earlier than they did, on the new last day. */
  ended: { id: number; validUntil: string }[]
  /** Starting after the new last day: they never take place. */
  removed: number[]
  /** Those none of whose days ever comes: starting after the new last day, or ending before their first. */
  never: number[]
  /** The one the last day falls in: its people are told that it stops, even when its own last day does not change. */
  stopsAt: number | null
  /** The last one, ending later than it did, `from` its former last day on; null when nothing is lengthened. */
  lengthened: { id: number; from: string; validUntil: string | null } | null
}

/** What a new last day does to a chain: null leaves it open-ended. The end it has changes nothing. */
export function planChainEnd(chain: readonly ChainRule[], lastDay: string | null): ChainEnd {
  const none: ChainEnd = { ended: [], removed: [], never: [], stopsAt: null, lengthened: null }
  const last = chain.at(-1)
  if (last == null) return none
  const end = last.validUntil
  if (lastDay == null || (end != null && lastDay > end)) {
    return end == null ? none : { ...none, lengthened: { id: last.id, from: end, validUntil: lastDay } }
  }
  const removed = chain.filter(rule => rule.validFrom > lastDay).map(rule => rule.id)
  if (end === lastDay) return none
  return {
    ended: chain
      .filter(rule => rule.validFrom <= lastDay && (rule.validUntil == null || rule.validUntil > lastDay))
      .map(rule => ({ id: rule.id, validUntil: lastDay })),
    removed,
    never: chain
      .filter(rule => rule.validFrom > lastDay || daysOnWeekday(rule.weekDay, rule.validFrom, lastDay).length === 0)
      .map(rule => rule.id),
    stopsAt: chain.filter(rule => rule.validFrom <= lastDay).at(-1)?.id ?? null,
    lengthened: null,
  }
}

/** It goes with its schedules; or stays: changed on its own, with counts, or already begun (D32, D67). */
export type EndOutcome = 'goes' | 'own' | 'counted' | 'past'

/** What each event standing for a day after the last one does. */
export function planEndedEvents<T extends ComingEvent>(
  events: readonly T[],
  lastDay: string,
  now: Date,
): { event: T; outcome: EndOutcome }[] {
  return events.filter(event => event.occurrenceDay > lastDay).map(event => ({ event, outcome: outcomeOf(event, now) }))
}

function outcomeOf(event: ComingEvent, now: Date): EndOutcome {
  if (event.state === 'counted' || event.state === 'own') return event.state
  return event.startDate < now ? 'past' : 'goes'
}
