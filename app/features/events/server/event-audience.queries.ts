import type { Audience } from '~/features/events/model/audience'
import { type AudienceHolder, audienceFrom, ROWS, type Stored } from '~/features/events/server/event-audience-rows'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf } from '~/shared/utils/calendar-day'

export function stored(db: TransactionClient, holder: AudienceHolder, congregationId: number): Promise<Stored | null> {
  if ('eventId' in holder) {
    return db.event.findFirst({ where: { id: holder.eventId, congregationId }, select: ROWS })
  }
  if ('recurrenceRuleId' in holder) {
    return db.recurrenceRule.findFirst({ where: { id: holder.recurrenceRuleId, congregationId }, select: ROWS })
  }
  return db.eventTemplate.findFirst({ where: { id: holder.eventKindId, congregationId }, select: ROWS })
}

/** Who one is for; null for one that is not the congregation's. */
export async function audienceOf(
  db: TransactionClient,
  holder: AudienceHolder,
  congregationId: number,
): Promise<Audience | null> {
  const held = await stored(db, holder, congregationId)
  return held == null ? null : audienceFrom(held)
}

/** The audiences of several events, by event id. */
export async function audiencesOfEvents(
  db: TransactionClient,
  eventIds: readonly number[],
  congregationId: number,
): Promise<Map<number, Audience>> {
  if (eventIds.length === 0) return new Map()
  const events = await db.event.findMany({
    where: { id: { in: [...eventIds] }, congregationId },
    select: { id: true, ...ROWS },
  })
  return new Map(events.map(event => [event.id, audienceFrom(event)]))
}

/**
 * Whether something of a kind is private: its default, a repetition in force or to come, an event to come, or one gone by
 * with counts. Counting the kind for the averages is refused then.
 */
export async function kindHasPrivate(
  db: TransactionClient,
  kindId: number,
  { congregationId, now, timeZone }: { congregationId: number; now: Date; timeZone: string },
): Promise<boolean> {
  const isPrivate = { OR: [{ restricted: true }, { audience: { some: {} } }] }
  const today = dayOf(now, timeZone)
  // One query at a time: the transaction client runs one query at a time.
  const kinds = await db.eventTemplate.count({ where: { id: kindId, congregationId, ...isPrivate } })
  const rules = await db.recurrenceRule.count({
    where: {
      eventKindId: kindId,
      congregationId,
      AND: [isPrivate, { OR: [{ validUntil: null }, { validUntil: { gte: today } }] }],
    },
  })
  const events = await db.event.count({
    where: {
      templateId: kindId,
      congregationId,
      AND: [isPrivate, { OR: [{ endDate: { gte: now } }, { attendance: { isNot: null } }] }],
    },
  })
  return kinds + rules + events > 0
}
