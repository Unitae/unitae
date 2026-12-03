import { accountsOf, type CancelledAssignment } from '~/features/events/server/cancelled-assignments.queries'
import {
  type CancelledNotice,
  type MovedAssignment,
  PROGRAMME_ASSIGNMENT_TYPE,
  readCancelledPayload,
  readMovedPayload,
} from '~/features/events/server/notifications.server'
import { momentOf } from '~/features/events/server/repetition-notices.server'
import { notify } from '~/features/notifications/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'

const logger = createLogger('cancelled-notices')

// Who is told when events go with their published schedules (D67, D78).

/** What the notice is about: its debounce key, so another inside the half hour adds to it. */
export interface CancelledSubject {
  entityType: 'RecurrenceRule' | 'EventTemplate'
  entityId: number
  eventName: string
  /** The repetitions it is about: a notice about one, still waiting, is said in this one instead. */
  rules: number[]
}

interface NoticeContext {
  congregationId: number
  actorId: number
  timeZone: string
}

type CancelledLine = CancelledNotice['assignments'][number]

const keyOf = (line: { itemId: number; role: string; room?: { name: string | null } | null }) =>
  `${line.itemId}:${line.role}:${line.room?.name ?? ''}`

/**
 * Tells each person once, in one notice (D78): their published assignments that go, with their dates. What a notice still
 * waiting about the same says is said in this one; one still waiting that says an assignment moves says so no more, and
 * the cancellation names the date its reader knows. A person with no active account is skipped. `itemIds` are the
 * assignments of every event that goes, whoever is told.
 */
export async function tellCancelled(
  db: TransactionClient,
  subject: CancelledSubject,
  what: { assignments: CancelledAssignment[]; itemIds: number[] },
  ctx: NoticeContext,
): Promise<void> {
  const { congregationId } = ctx
  const known = await forgetMoves(db, what.itemIds, congregationId)
  const lines = new Map<number, CancelledLine[]>()
  for (const each of what.assignments) {
    const { memberId } = each.target
    lines.set(memberId, [...(lines.get(memberId) ?? []), cancelledLine(each, known, ctx.timeZone)])
  }
  const accounts = await accountsOf(db, lines.keys(), congregationId)
  for (const [memberId, assignments] of lines) {
    const recipientId = accounts.get(memberId)
    if (recipientId == null) {
      logger.debug('cancelled notice skipped: no active linked account', { memberId, ...subject })
      continue
    }
    // One person's notice that fails is logged and undoes only itself, never the others'.
    await inSavepoint(db, () => tellOne(db, { subject, recipientId, assignments }, ctx)).catch(err => {
      if (err instanceof SavepointLostError) throw err
      logger.error('cancelled notice failed', { err, congregationId, recipientId, ...subject })
    })
  }
}

function cancelledLine(
  { target, event }: CancelledAssignment,
  known: ReadonlyMap<string, string>,
  timeZone: string,
): CancelledLine {
  const line = {
    itemId: target.entityId,
    assignmentName: target.assignmentName,
    ...(target.room != null && { room: target.room }),
    role: target.role,
    ...(target.group != null && { group: target.group }),
  }
  return { ...line, date: known.get(keyOf(line)) ?? momentOf(event, timeZone) }
}

/** One person's notice, with what those still waiting about the subject, or one of its repetitions, say. */
async function tellOne(
  db: TransactionClient,
  notice: { subject: CancelledSubject; recipientId: number; assignments: CancelledLine[] },
  ctx: NoticeContext,
) {
  const { subject, recipientId, assignments } = notice
  const { congregationId } = ctx
  const held = await db.notificationEvent.findMany({
    where: {
      type: PROGRAMME_ASSIGNMENT_TYPE.cancelled,
      congregationId,
      recipientId,
      status: 'pending',
      OR: [
        { entityType: subject.entityType, entityId: subject.entityId },
        { entityType: 'RecurrenceRule', entityId: { in: subject.rules } },
      ],
    },
    orderBy: { id: 'asc' },
    select: { id: true, payload: true },
  })
  await cancelNotices(
    db,
    held.map(each => each.id),
    congregationId,
  )
  const payload: CancelledNotice = {
    eventName: subject.eventName,
    assignments: [...held.flatMap(each => readCancelledPayload(each.payload).assignments), ...assignments],
    link: '/board',
  }
  await notify(db, {
    type: PROGRAMME_ASSIGNMENT_TYPE.cancelled,
    entityType: subject.entityType,
    entityId: subject.entityId,
    congregationId,
    recipientId,
    actorId: ctx.actorId,
    payload,
  })
}

/**
 * Takes the assignments that go out of the « change de date » notices still waiting, and answers the date their reader
 * knows for each. One left with nothing to say is cancelled.
 */
async function forgetMoves(
  db: TransactionClient,
  itemIds: number[],
  congregationId: number,
): Promise<Map<string, string>> {
  const gone = new Set(itemIds)
  const known = new Map<string, string>()
  if (gone.size === 0) return known
  const waiting = await db.notificationEvent.findMany({
    where: { congregationId, type: PROGRAMME_ASSIGNMENT_TYPE.moved, status: 'pending' },
    select: { id: true, payload: true },
  })
  for (const notice of waiting) {
    const moves = readMovedPayload(notice.payload)
    const kept = moves.filter(move => !gone.has(move.itemId))
    if (kept.length === moves.length) continue
    for (const move of moves) if (gone.has(move.itemId)) known.set(keyOf(move), move.before)
    await keepMoves(db, notice, kept, congregationId)
  }
  return known
}

async function keepMoves(
  db: TransactionClient,
  notice: { id: number; payload: unknown },
  moves: MovedAssignment[],
  congregationId: number,
) {
  if (moves.length === 0) return cancelNotices(db, [notice.id], congregationId)
  const payload = JSON.stringify({ ...JSON.parse(String(notice.payload)), moves })
  await db.notificationEvent.updateMany({
    where: { id: notice.id, congregationId, status: 'pending' },
    data: { payload },
  })
}

/** Cancels the notices still waiting that name people in repetitions that go: they are announced no more. */
export async function forgetAnnounced(db: TransactionClient, ruleIds: number[], congregationId: number): Promise<void> {
  if (ruleIds.length === 0) return
  const waiting = await db.notificationEvent.findMany({
    where: {
      congregationId,
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      entityType: 'RecurrenceRule',
      entityId: { in: ruleIds },
      status: 'pending',
    },
    select: { id: true },
  })
  await cancelNotices(
    db,
    waiting.map(notice => notice.id),
    congregationId,
  )
}

async function cancelNotices(db: TransactionClient, ids: number[], congregationId: number) {
  if (ids.length === 0) return
  await db.notificationEvent.updateMany({
    where: { id: { in: ids }, congregationId, status: 'pending' },
    data: { status: 'cancelled', processedAt: new Date() },
  })
}
