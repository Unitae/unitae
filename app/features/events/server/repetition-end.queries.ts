import type { ComingEvent } from '~/features/events/model/repetition-change'
import type { ChainRule } from '~/features/events/model/repetition-end'
import { chainOf, followedOn } from '~/features/events/model/repetition-take-over'
import { accountsOf, cancelledAssignments } from '~/features/events/server/cancelled-assignments.queries'
import { comingEvents } from '~/features/events/server/repetition-events.queries'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf } from '~/shared/utils/calendar-day'

interface EndContext {
  congregationId: number
  timeZone: string
  now: Date
}

const CHAIN_SELECT = {
  id: true,
  eventKindId: true,
  weekDay: true,
  startTime: true,
  endTime: true,
  name: true,
  validFrom: true,
  validUntil: true,
  generatedUntil: true,
} as const

/** A repetition and the change to come its row shows (chainOf), and the day another takes over. Empty for another congregation's. */
export async function chainRules(db: TransactionClient, ruleId: number, { congregationId, timeZone, now }: EndContext) {
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId },
    select: { eventKindId: true },
  })
  if (rule == null) return { chain: [], follows: null }
  const rules = await db.recurrenceRule.findMany({
    where: { eventKindId: rule.eventKindId, congregationId },
    orderBy: { id: 'asc' },
    select: CHAIN_SELECT,
  })
  const chain = chainOf(rules, ruleId, dayOf(now, timeZone))
  return { chain, follows: followedOn(rules, chain) }
}

/** The chain's events standing for a day from `from` on, in its order. */
export async function chainEvents(
  db: TransactionClient,
  chain: readonly { id: number; eventKindId: number }[],
  from: string,
  ctx: EndContext,
) {
  const events: (ComingEvent & { ruleId: number; name: string })[] = []
  for (const rule of chain) {
    const coming = await comingEvents(db, rule.eventKindId, rule.id, from, ctx)
    events.push(...coming.events.map(event => ({ ...event, ruleId: rule.id })))
  }
  return events
}

/** What « Arrêter… » shows: the repetition and its change to come, and their coming events, with whom each would tell. */
export interface RepetitionEnd {
  kindId: number
  chain: ChainRule[]
  /** The day another repetition takes over, on a row of its own. */
  follows: string | null
  /** `told`: the people of its published assignments, told that they are cancelled. */
  events: (ComingEvent & { told: number[] })[]
}

/** Null for a repetition that is not the congregation's. */
export async function repetitionEnd(
  db: TransactionClient,
  ruleId: number,
  ctx: EndContext,
): Promise<RepetitionEnd | null> {
  const { chain, follows } = await chainRules(db, ruleId, ctx)
  const [first] = chain
  if (first == null) return null
  const { congregationId } = ctx
  const events = await chainEvents(db, chain, dayOf(ctx.now, ctx.timeZone), ctx)
  const cancelled = await cancelledAssignments(
    db,
    events.map(event => event.id),
    { congregationId, now: ctx.now },
  )
  const accounts = await accountsOf(
    db,
    cancelled.map(each => each.target.memberId),
    congregationId,
  )
  const told = new Map<number, Set<number>>()
  for (const { event, target } of cancelled) {
    if (!accounts.has(target.memberId)) continue
    told.set(event.id, (told.get(event.id) ?? new Set()).add(target.memberId))
  }
  return {
    kindId: first.eventKindId,
    follows,
    chain: chain.map(({ id, weekDay, validFrom, validUntil }) => ({ id, weekDay, validFrom, validUntil })),
    events: events.map(({ ruleId: _rule, name: _name, ...event }) => ({
      ...event,
      told: [...(told.get(event.id) ?? [])],
    })),
  }
}
