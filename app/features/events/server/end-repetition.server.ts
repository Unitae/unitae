import { daysOnWeekday } from '~/features/events/model/programme-dates'
import { planChainEnd, planEndedEvents } from '~/features/events/model/repetition-end'
import { cancelledAssignments } from '~/features/events/server/cancelled-assignments.queries'
import { forgetStopped, type StoppedRule, tellCancelled } from '~/features/events/server/cancelled-notices.server'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { cancelPendingAssignmentNotices } from '~/features/events/server/notify-assignment.server'
import { chainEvents, chainRules, namedBy } from '~/features/events/server/repetition-end.queries'
import { tellNamed } from '~/features/events/server/repetition-notices.server'
import { AuditAction, audit, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import { addDays, dayOf } from '~/shared/utils/calendar-day'

const logger = createLogger('end-repetition')

interface EndContext {
  congregationId: number
  actorId: number
  timeZone: string
  now: Date
}

export type EndRepetitionResult =
  /** What became of it, `id` null once it is gone whole, and how many of its events were deleted. */
  | { id: number | null; done: 'ended' | 'removed' | 'lengthened' | 'same'; deleted: number }
  /** A last day gone by; a repetition that has ended. */
  | { refused: 'past' | 'ended' }

type Chain = Awaited<ReturnType<typeof chainRules>>['chain']

/**
 * « Arrêter… » and « Changer la fin… » (spec D32, D67, D78): gives a repetition and its changes to come their last day,
 * or none. Earlier than it was, the events standing for a day after it go with their schedules, prepared ones too, but
 * those changed on their own, counted or begun (planEndedEvents); a change starting after it never takes place, and a
 * repetition that has not started goes whole. Later, or with no end, the weeks after its former end come back: the job,
 * whose mark had gone past it, makes them again.
 *
 * Its kind's row is locked first, then its events, like the recurring-events job and a change. The people of published
 * assignments that go are told, and those it names that it stops (tellCancelled). Null for a repetition that is not the
 * congregation's.
 */
export async function endRepetition(
  db: TransactionClient,
  ruleId: number,
  lastDay: string | null,
  ctx: EndContext,
): Promise<EndRepetitionResult | null> {
  const { congregationId, timeZone, now } = ctx
  const found = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId },
    select: { eventKindId: true },
  })
  if (found == null) return null
  await lockTemplates(db, [found.eventKindId], congregationId)
  const { chain } = await chainRules(db, ruleId, ctx)
  const [rule] = chain
  if (rule == null) return null
  const today = dayOf(now, timeZone)
  if (rule.validUntil != null && rule.validUntil < today) return { refused: 'ended' }
  if (lastDay != null && lastDay < today) return { refused: 'past' }

  const plan = planChainEnd(chain, lastDay)
  if (plan.lengthened != null) {
    await lengthen(db, chain, plan.lengthened, ctx)
    return { id: ruleId, done: 'lengthened', deleted: 0 }
  }
  if (lastDay == null || (plan.ended.length === 0 && plan.removed.length === 0)) {
    return { id: ruleId, done: 'same', deleted: 0 }
  }
  return stop(db, chain, { lastDay, ...plan }, ctx)
}

async function stop(
  db: TransactionClient,
  chain: Chain,
  plan: {
    lastDay: string
    ended: { id: number; validUntil: string }[]
    removed: number[]
    never: number[]
    stopsAt: number | null
  },
  ctx: EndContext,
): Promise<EndRepetitionResult> {
  const { congregationId, actorId, timeZone, now } = ctx
  const { lastDay } = plan
  const ids = chain.map(rule => rule.id)
  // A count, a part or an answer written meanwhile waits for this, or is seen by it.
  await db.$queryRaw`SELECT "id" FROM "Event" WHERE "recurrenceRuleId" = ANY(${ids}) AND "congregationId" = ${congregationId} AND "occurrenceDay" > ${lastDay} ORDER BY "id" FOR UPDATE`
  const planned = planEndedEvents(await chainEvents(db, chain, addDays(lastDay, 1), ctx), lastDay, now)
  const gone = planned.filter(each => each.outcome === 'goes').map(each => each.event.id)
  const assignments = await cancelledAssignments(db, gone, { congregationId, now, own: namedBy(chain) })
  const itemIds = await deleteEvents(db, gone, ctx)
  // Before their repetitions: what stays is an event of its own from then on, whatever it stood for.
  const stays = planned.filter(each => each.outcome !== 'goes' && plan.removed.includes(each.event.ruleId))
  await db.event.updateMany({
    where: { id: { in: stays.map(each => each.event.id) }, congregationId },
    data: { recurrenceRuleId: null, occurrenceDay: null },
  })
  for (const { id, validUntil } of plan.ended) {
    await db.recurrenceRule.update({ where: { id_congregationId: { id, congregationId } }, data: { validUntil } })
  }
  await removeRules(db, chain, plan.removed, { congregationId, yesterday: addDays(dayOf(now, timeZone), -1) })

  const [rule] = chain
  if (rule == null) throw new Error('a repetition to stop')
  const removed = plan.removed.includes(rule.id)
  audit({
    action: removed ? AuditAction.RecurrenceRuleDeleted : AuditAction.RecurrenceRuleEnded,
    congregationId,
    actorId,
    entityType: 'RecurrenceRule',
    entityId: rule.id,
    metadata: {
      ...(removed ? {} : { lastDay }),
      deleted: gone.length,
      ...(plan.removed.length > (removed ? 1 : 0) && { changesRemoved: plan.removed.filter(id => id !== rule.id) }),
    },
  })
  const kind = await db.eventTemplate.findFirst({
    where: { id: rule.eventKindId, congregationId },
    select: { name: true, wholeDays: true },
  })
  const stopped: StoppedRule[] = chain
    .filter(each => plan.removed.includes(each.id) || each.id === plan.stopsAt)
    .map(each => ({
      ...each,
      wholeDays: kind?.wholeDays ?? false,
      lastDay: each.id === plan.stopsAt ? lastDay : null,
      over: plan.never.includes(each.id),
    }))
  await inSavepoint(db, () =>
    tellCancelled(
      db,
      {
        entityType: 'RecurrenceRule',
        entityId: rule.id,
        eventName: rule.name ?? kind?.name ?? '',
        rules: chain.map(each => each.id),
      },
      { assignments, stopped, itemIds },
      { congregationId, actorId, timeZone, now },
    ),
  ).catch(err => {
    // What fails before anyone's own notice is logged, and undoes the notices, never the stop they follow.
    if (err instanceof SavepointLostError) throw err
    logger.error('cancelled notice failed', { err, congregationId, ruleId: rule.id })
  })
  return { id: removed ? null : rule.id, done: removed ? 'removed' : 'ended', deleted: gone.length }
}

/** Deletes events with their schedules, and the notices still waiting for their assignments, each recorded; their items. */
async function deleteEvents(
  db: TransactionClient,
  ids: number[],
  { congregationId, actorId }: EndContext,
): Promise<number[]> {
  if (ids.length === 0) return []
  const items = await db.item.findMany({ where: { eventId: { in: ids }, congregationId }, select: { id: true } })
  const itemIds = items.map(item => item.id)
  await cancelPendingAssignmentNotices(db, congregationId, itemIds)
  await db.event.deleteMany({ where: { id: { in: ids }, congregationId } })
  for (const id of ids) {
    await auditInTransaction(db, {
      action: AuditAction.EventDeleted,
      congregationId,
      actorId,
      entityType: 'Event',
      entityId: id,
    })
  }
  return itemIds
}

/**
 * Deletes repetitions that never take place. A kind's mark says what was made for all it ever had, and is read with that
 * of its only repetition, the later of the two: with one left or none, it goes back to yesterday, or the weeks made for
 * the one that goes would pass for left out on purpose. Never to no mark at all: a first run would start after the kind's
 * last event, one that stayed among them. With none left the kind loses its weekday too, or the job would give it one.
 */
async function removeRules(
  db: TransactionClient,
  chain: Chain,
  ids: number[],
  { congregationId, yesterday }: { congregationId: number; yesterday: string },
) {
  const [rule] = chain
  if (rule == null || ids.length === 0) return
  await db.recurrenceRule.deleteMany({ where: { id: { in: ids }, congregationId } })
  const left = await db.recurrenceRule.count({ where: { eventKindId: rule.eventKindId, congregationId } })
  if (left > 1) return
  await db.eventTemplate.update({
    where: { id_congregationId: { id: rule.eventKindId, congregationId } },
    data: { generatedUntil: yesterday, ...(left === 0 && { weekDay: null }) },
  })
}

async function lengthen(
  db: TransactionClient,
  chain: Chain,
  to: { id: number; from: string; validUntil: string | null },
  ctx: EndContext,
) {
  const { congregationId } = ctx
  const rule = chain.find(each => each.id === to.id)
  if (rule == null) return
  // The job's mark goes past an end: put back to it, the weeks after it are to make, not left out on purpose.
  const generatedUntil = earlier(rule.generatedUntil, to.from)
  await db.recurrenceRule.update({
    where: { id_congregationId: { id: to.id, congregationId } },
    data: { validUntil: to.validUntil, generatedUntil },
  })
  const kind = await db.eventTemplate.findFirst({
    where: { id: rule.eventKindId, congregationId },
    select: { generatedUntil: true, _count: { select: { rules: true } } },
  })
  // The kind's only repetition ever shares its mark (extendTemplate).
  if (kind?._count.rules === 1) {
    await db.eventTemplate.update({
      where: { id_congregationId: { id: rule.eventKindId, congregationId } },
      data: { generatedUntil: earlier(kind.generatedUntil, to.from) },
    })
  }
  audit({
    action: AuditAction.RecurrenceRuleUpdated,
    congregationId,
    actorId: ctx.actorId,
    entityType: 'RecurrenceRule',
    entityId: rule.id,
    metadata: { fields: ['validUntil'], lastDay: to.validUntil },
  })
  const ids = chain.map(each => each.id)
  await forgetStopped(db, ids, to.validUntil, { congregationId, today: dayOf(ctx.now, ctx.timeZone) })
  // Stopped before any of its days came, it was announced no more (tellCancelled): its people are told of it after all.
  if (daysOnWeekday(rule.weekDay, rule.validFrom, to.from).length > 0) return
  await inSavepoint(db, () => tellNamed(db, rule.id, {}, ctx)).catch(err => {
    if (err instanceof SavepointLostError) throw err
    logger.error('repetition notice failed', { err, congregationId, ruleId: rule.id })
  })
}

const earlier = (mark: string | null, day: string) => (mark == null || mark < day ? mark : day)
