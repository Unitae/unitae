import type { ComingEvent } from '~/features/events/model/repetition-change'
import type { ChainRule } from '~/features/events/model/repetition-end'
import { chainOf, followedOn, takeOvers } from '~/features/events/model/repetition-take-over'
import { type RuleAssignees, readRuleAssignees } from '~/features/events/model/rule-values'
import {
  accountsOf,
  cancelledAssignments,
  namedIn,
  unheardOf,
} from '~/features/events/server/cancelled-assignments.queries'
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
  assignees: true,
  createdAt: true,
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
  const replacing = new Set([...takeOvers(rules, null).values()].map(each => each.id))
  return {
    chain: chain.map(each => ({ ...each, replaces: replacing.has(each.id) })),
    follows: followedOn(rules, chain),
  }
}

/** Who the repetition of an event names in its duties, read from its chain. */
export function namedBy(chain: readonly { id: number; assignees: unknown }[]) {
  const byRule = new Map<number | null, RuleAssignees>(chain.map(rule => [rule.id, readRuleAssignees(rule.assignees)]))
  return (event: { recurrenceRuleId: number | null }): RuleAssignees => byRule.get(event.recurrenceRuleId) ?? {}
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
  /**
   * `named`: the people it names who have an account, told that it stops; `unheard`, those of them not told of it yet, who
   * are told nothing when none of its days ever comes.
   */
  chain: (ChainRule & { named: number[]; unheard: number[] })[]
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
  const own = namedBy(chain)
  const cancelled = await cancelledAssignments(
    db,
    events.map(event => event.id),
    { congregationId, now: ctx.now, own },
  )
  const named = await namedIn(db, chain, congregationId)
  const accounts = await accountsOf(
    db,
    [...[...named.values()].flatMap(people => [...people.keys()]), ...cancelled.map(each => each.target.memberId)],
    congregationId,
  )
  const unheard = await unheardOf(db, chain, ctx)
  const told = new Map<number, Set<number>>()
  for (const { event, target } of cancelled) {
    if (!accounts.has(target.memberId)) continue
    told.set(event.id, (told.get(event.id) ?? new Set()).add(target.memberId))
  }
  return {
    kindId: first.eventKindId,
    follows,
    chain: chain.map(({ id, weekDay, validFrom, validUntil }) => {
      const people = [...(named.get(id)?.keys() ?? [])].filter(memberId => accounts.has(memberId))
      const isUnheard = (memberId: number) => unheard.has(`${id}:${accounts.get(memberId)}`)
      return { id, weekDay, validFrom, validUntil, named: people, unheard: people.filter(isUnheard) }
    }),
    events: events.map(({ ruleId: _rule, name: _name, ...event }) => ({
      ...event,
      told: [...(told.get(event.id) ?? [])],
    })),
  }
}
