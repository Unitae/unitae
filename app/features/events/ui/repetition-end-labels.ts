import { type EndOutcome, endOf, planChainEnd, planEndedEvents } from '~/features/events/model/repetition-end'
import type { RepetitionEnd } from '~/features/events/server/repetition-end.queries'
import * as m from '~/i18n/paraglide/messages'
import { dayOf, isCalendarDay } from '~/shared/utils/calendar-day'
import { formatDay, shortDay } from '~/shared/utils/format-day'

interface EndContext {
  today: string
  now: Date
  timeZone: string
}

export interface EndPreview {
  /** What saving it does; `same` while the date is being typed, gone by, or the end it has. */
  does: 'stop' | 'remove' | 'lengthen' | 'same'
  lines: string[]
}

/** How many of the events that stay are named. */
const NAMED = 3

/**
 * What « Arrêter… » and « Changer la fin… » say a last day does (null for « Sans fin »), by the plan the save follows:
 * what goes, what stays, how many people are told (D67, D78).
 */
export function endPreview(end: RepetitionEnd, lastDay: string | null, ctx: EndContext): EndPreview {
  const [first] = end.chain
  const nothing: EndPreview = { does: 'same', lines: [] }
  if (first == null || (lastDay != null && (!isCalendarDay(lastDay) || lastDay < ctx.today))) return nothing
  const plan = planChainEnd(end.chain, lastDay)
  const follows = end.follows == null ? [] : [m.repetitions_end_follows({ day: shortDay(end.follows, ctx.today) })]
  if (plan.lengthened != null) return { does: 'lengthen', lines: [lengthenedLine(plan.lengthened, ctx), ...follows] }
  if (lastDay == null || (plan.ended.length === 0 && plan.removed.length === 0)) return nothing
  const removed = plan.removed.includes(first.id)
  const planned = planEndedEvents(end.events, lastDay, ctx.now)
  const changes = end.chain.filter(rule => rule.id !== first.id && plan.removed.includes(rule.id))
  const told = new Set([
    ...planned.flatMap(({ event, outcome }) => (outcome === 'goes' ? event.told : [])),
    ...end.chain.flatMap(rule => {
      if (!plan.removed.includes(rule.id) && rule.id !== plan.stopsAt) return []
      // Not told of it yet: nothing to say of one none of whose days ever comes.
      return plan.never.includes(rule.id) ? rule.named.filter(memberId => !rule.unheard.includes(memberId)) : rule.named
    }),
  ])
  return {
    does: removed ? 'remove' : 'stop',
    lines: [
      ...(removed ? [m.repetitions_end_not_started()] : []),
      ...(removed ? [] : changes.map(rule => m.repetitions_end_change({ day: shortDay(rule.validFrom, ctx.today) }))),
      goesLine(planned.filter(each => each.outcome === 'goes').map(each => each.event)),
      ...staysLines(planned, ctx),
      ...follows,
      told.size === 0 ? m.repetitions_end_nobody() : m.repetitions_end_told({ count: told.size }),
    ],
  }
}

function lengthenedLine(lengthened: { from: string; validUntil: string | null }, { today }: EndContext): string {
  const from = shortDay(lengthened.from, today)
  return lengthened.validUntil == null
    ? m.repetitions_end_goes_on({ from })
    : m.repetitions_end_goes_on_until({ from, until: shortDay(lengthened.validUntil, today) })
}

function goesLine(events: { state: string }[]): string {
  const count = events.length
  const prepared = events.filter(event => event.state === 'prepared').length
  if (count === 0) return m.repetitions_end_none()
  if (prepared === 0) return m.repetitions_end_goes({ count })
  if (count === 1) return m.repetitions_end_goes_one_prepared()
  return m.repetitions_end_goes_prepared({
    events: m.repetitions_end_goes_count({ count }),
    prepared: m.repetitions_end_prepared_count({ count: prepared }),
  })
}

const STAYS: [Exclude<EndOutcome, 'goes'>, (args: { count: number; days: string }) => string][] = [
  ['own', args => m.repetitions_end_own(args)],
  ['counted', args => m.repetitions_end_counted(args)],
  ['past', args => m.repetitions_end_past(args)],
]

function staysLines(
  planned: { event: { startDate: Date; occurrenceDay: string }; outcome: EndOutcome }[],
  { timeZone }: EndContext,
): string[] {
  return STAYS.flatMap(([outcome, line]) => {
    const days = planned
      .filter(each => each.outcome === outcome)
      .map(each =>
        formatDay(dayOf(each.event.startDate, timeZone), { weekday: 'short', day: 'numeric', month: 'short' }),
      )
    if (days.length === 0) return []
    const named = `${days.slice(0, NAMED).join(', ')}${days.length > NAMED ? '…' : ''}`
    return [line({ count: days.length, days: named })]
  })
}

/** The day the dialog opens on: the last day it has, or none: what stops is for the person to say. */
export const firstLastDay = (end: RepetitionEnd): string => endOf(end.chain) ?? ''
