import type { KindDeletion } from '~/features/events/model/kind-deletion.type'
import { takeOvers } from '~/features/events/model/repetition-take-over'
import { accountsOf, cancelledAssignments } from '~/features/events/server/cancelled-assignments.queries'
import { UNTOUCHED_EVENT } from '~/features/events/server/untouched-event-filter'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf } from '~/shared/utils/calendar-day'

interface DeletionContext {
  congregationId: number
  timeZone: string
  now: Date
}

/** A kind's events with attendance counts, which keep it (D67): an emptied count holds nothing. */
export function countedEvents(db: TransactionClient, kindId: number, congregationId: number): Promise<number> {
  return db.attendance.count({
    where: {
      congregationId,
      event: { templateId: kindId },
      OR: [{ inPerson: { not: null } }, { online: { not: null } }],
    },
  })
}

/**
 * A kind's repetitions that stop with it, in force or to come: one that has ended goes unsaid. And how many rows they are
 * on « Évènements récurrents », a change to come on its repetition's.
 */
export async function rulesGoing(
  db: TransactionClient,
  kindId: number,
  { congregationId, timeZone, now }: DeletionContext,
): Promise<{ ids: number[]; rows: number }> {
  const today = dayOf(now, timeZone)
  const rules = await db.recurrenceRule.findMany({
    where: {
      eventKindId: kindId,
      congregationId,
      OR: [{ validUntil: null }, { validUntil: { gte: today } }],
    },
    orderBy: { id: 'asc' },
    select: { id: true, eventKindId: true, weekDay: true, validFrom: true, validUntil: true },
  })
  return { ids: rules.map(rule => rule.id), rows: rules.length - takeOvers(rules, today).size }
}

/** The assignments its events to come take with them, whose people are told. */
export async function assignmentsGoing(
  db: TransactionClient,
  kindId: number,
  { congregationId, now }: Pick<DeletionContext, 'congregationId' | 'now'>,
) {
  const events = await db.event.findMany({
    where: { templateId: kindId, congregationId, startDate: { gte: now } },
    select: { id: true },
  })
  return cancelledAssignments(
    db,
    events.map(event => event.id),
    { congregationId, now },
  )
}

/** Null for a kind that is not the congregation's. */
export async function kindDeletion(
  db: TransactionClient,
  kindId: number,
  ctx: DeletionContext,
): Promise<KindDeletion | null> {
  const { congregationId, now } = ctx
  const kind = await db.eventTemplate.findFirst({ where: { id: kindId, congregationId }, select: { id: true } })
  if (kind == null) return null
  const of = { templateId: kindId, congregationId }
  const [counted, coming, untouched, past, scheduleTemplates, rules] = await Promise.all([
    countedEvents(db, kindId, congregationId),
    db.event.count({ where: { ...of, startDate: { gte: now } } }),
    db.event.count({ where: { ...of, startDate: { gte: now }, ...UNTOUCHED_EVENT } }),
    db.event.count({ where: { ...of, startDate: { lt: now } } }),
    db.scheduleTemplate.count({
      where: { congregationId, eventKinds: { some: { eventKindId: kindId }, every: { eventKindId: kindId } } },
    }),
    rulesGoing(db, kindId, ctx),
  ])
  const assignments = await assignmentsGoing(db, kindId, ctx)
  const told = await accountsOf(
    db,
    assignments.map(each => each.target.memberId),
    congregationId,
  )
  return {
    counted,
    coming,
    prepared: coming - untouched,
    past,
    repetitions: rules.rows,
    scheduleTemplates,
    told: told.size,
  }
}
