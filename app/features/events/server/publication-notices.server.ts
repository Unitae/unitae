import { forgetMoves, keyOf } from '~/features/events/server/cancelled-notices.server'
import { ASSIGNMENT_DELAY_MINUTES, PROGRAMME_ASSIGNMENT_TYPE } from '~/features/events/server/notifications.server'
import {
  type AssignmentChangeType,
  buildAssignmentContext,
  type NoticeBatch,
  notifyAssignment,
} from '~/features/events/server/notify-assignment.server'
import { cancelPendingAssignmentNotices } from '~/features/events/server/pending-notices.server'
import {
  assignmentKey,
  assignmentsOfEvents,
  type EventAssignment,
  type PublishedSchedule,
} from '~/features/events/server/published-assignments.queries'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'

const logger = createLogger('publication-notices')

// What a repetition publishes, or gives to another, is told as a publication or one event's change by hand tells it (user,
// 2026-12-04): one notice per assignment, so a mistake put right within the half hour is told nobody. Those of one night,
// or of one change, leave together, in one e-mail per person (the notice types' `batch`).

const together = (key: string): NoticeBatch => ({
  key,
  leavesAt: new Date(Date.now() + ASSIGNMENT_DELAY_MINUTES * 60_000),
})

/** Tells the people of the schedules the recurring-events job published, in its transaction: they stand or fall together. */
export async function tellPublishedByJob(
  db: TransactionClient,
  published: PublishedSchedule[],
  ctx: { congregationId: number; timeZone: string },
): Promise<void> {
  if (published.length === 0) return
  const locale = await localeOf(db, ctx.congregationId)
  const batch = together('recurring-events')
  for (const { event, targets } of published) {
    for (const target of targets) {
      await tell(db, PROGRAMME_ASSIGNMENT_TYPE.assigned, { target, event }, { ...ctx, actorId: null, locale, batch })
    }
  }
}

/** The congregation's language: what a notice's date is written in, as when a person publishes. */
export async function localeOf(db: TransactionClient, congregationId: number): Promise<string> {
  const { locale } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { locale: true },
  })
  return locale
}

/**
 * Tells who a repetition's change gave a published assignment, and who it took one from, each person in one e-mail:
 * `before` was read before it. A schedule that went back to a draft tells nobody, and what waited for it goes; one it
 * published tells its people. Answers the assignments just given (assignmentKey), to be told of no move besides.
 */
export async function tellChangedHands(
  db: TransactionClient,
  before: EventAssignment[],
  ctx: { ruleId: number; eventIds: number[]; congregationId: number; actorId: number; timeZone: string },
): Promise<Set<string>> {
  const now = await assignmentsOfEvents(db, ctx.eventIds, ctx.congregationId)
  const keysOf = (assignments: EventAssignment[]) => new Set(assignments.map(each => assignmentKey(each.target)))
  const published = (assignments: EventAssignment[]) => assignments.filter(each => each.published)
  const [had, has, holds] = [keysOf(published(before)), keysOf(published(now)), keysOf(now)]
  const given = published(now).filter(each => !had.has(assignmentKey(each.target)))
  const lost = published(before).filter(each => !has.has(assignmentKey(each.target)))
  // Still theirs, in a schedule that is a draft again: nothing is told, and what waited is forgotten.
  const withdrawn = lost.filter(each => holds.has(assignmentKey(each.target)))
  const taken = lost.filter(each => !holds.has(assignmentKey(each.target)))
  await cancelPendingAssignmentNotices(
    db,
    ctx.congregationId,
    withdrawn.map(each => each.target.entityId),
  )
  const known = await forgetMoves(
    db,
    taken.map(each => each.target.entityId),
    ctx.congregationId,
  )
  const locale = await localeOf(db, ctx.congregationId)
  const batch = together(`recurrence:${ctx.ruleId}`)
  for (const each of taken) {
    const knownDate = known.get(keyOf({ ...each.target, itemId: each.target.entityId }))
    await tell(db, PROGRAMME_ASSIGNMENT_TYPE.unassigned, each, { ...ctx, locale, batch, knownDate })
  }
  for (const each of given) await tell(db, PROGRAMME_ASSIGNMENT_TYPE.assigned, each, { ...ctx, locale, batch })
  return keysOf(given)
}

/** One notice, in a savepoint of its own: one that fails is logged and undoes only itself. */
async function tell(
  db: TransactionClient,
  type: AssignmentChangeType,
  { target, event }: Pick<EventAssignment, 'target' | 'event'>,
  ctx: {
    congregationId: number
    actorId: number | null
    timeZone: string
    locale: string
    batch: NoticeBatch
    knownDate?: string
  },
) {
  const { congregationId } = ctx
  const notice = buildAssignmentContext({
    event,
    assignmentName: target.assignmentName,
    room: target.room,
    entityType: target.entityType,
    entityId: target.entityId,
    congregationId,
    actorId: ctx.actorId,
    locale: ctx.locale,
    timezone: ctx.timeZone,
    together: ctx.batch,
    knownDate: ctx.knownDate,
  })
  await inSavepoint(db, () =>
    notifyAssignment(db, notice, { type, memberId: target.memberId, role: target.role, group: target.group }),
  ).catch(err => {
    if (err instanceof SavepointLostError) throw err
    logger.error('assignment notification failed', { err, type, congregationId, eventId: event.id, ...target })
  })
}
