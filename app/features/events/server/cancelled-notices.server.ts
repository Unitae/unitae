import { dayNameInSentence } from '~/features/events/model/day-label'
import {
  accountsOf,
  type CancelledAssignment,
  namedIn,
  unheardOf,
} from '~/features/events/server/cancelled-assignments.queries'
import {
  type CancelledNotice,
  type MovedAssignment,
  PROGRAMME_ASSIGNMENT_TYPE,
  readCancelledPayload,
  readMovedPayload,
} from '~/features/events/server/notifications.server'
import { momentOf } from '~/features/events/server/repetition-notices.server'
import { notify } from '~/features/notifications/index.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import { dayOf } from '~/shared/utils/calendar-day'
import { shortDay } from '~/shared/utils/format-day'

const logger = createLogger('cancelled-notices')

// Who is told when events go with their published schedules, and when a repetition stops (D67, D78).

/** What the notice is about: its debounce key, so another inside the half hour adds to it. */
export interface CancelledSubject {
  entityType: 'RecurrenceRule' | 'EventTemplate'
  entityId: number
  eventName: string
  /** The repetitions it is about: what a notice still waiting says of one that stops is said anew here, or no more. */
  rules: number[]
}

/** A repetition that stops, on its last day (null when it starts after it). */
export interface StoppedRule {
  id: number
  weekDay: number
  startTime: string
  assignees: unknown
  createdAt: Date
  replaces: boolean
  wholeDays: boolean
  lastDay: string | null
  /** Nothing of it is left to announce: a notice naming someone in it that still waits does not leave. */
  over: boolean
}

interface NoticeContext {
  congregationId: number
  actorId: number
  timeZone: string
  now: Date
}

type CancelledLine = CancelledNotice['assignments'][number]
type StoppedLine = CancelledNotice['stopped'][number]

const keyOf = (line: { itemId: number; role: string; room?: { name: string | null } | null }) =>
  `${line.itemId}:${line.role}:${line.room?.name ?? ''}`

/**
 * Tells each person once, in one notice (D78): their published assignments that go, and the repetition that no longer
 * names them, instead of its dates. What a notice still waiting about them says is said in this one; one still waiting
 * that says an assignment moves says so no more, and the cancellation names the date its reader knows. Someone about to
 * be told for the first time of a repetition that is over is told nothing. A person with no active account is
 * skipped. `itemIds` are the assignments of every event that goes, whoever is told.
 */
export async function tellCancelled(
  db: TransactionClient,
  subject: CancelledSubject,
  what: { assignments: CancelledAssignment[]; stopped: StoppedRule[]; itemIds: number[] },
  ctx: NoticeContext,
): Promise<void> {
  const { congregationId } = ctx
  const known = await forgetMoves(db, what.itemIds, congregationId)
  const unheard = await forgetNotHeard(db, what.stopped, ctx)
  const lines = new Map<number, PersonLines>()
  const linesOf = (memberId: number) => {
    const held = lines.get(memberId) ?? { assignments: [], stopped: [] }
    lines.set(memberId, held)
    return held
  }
  for (const each of what.assignments) {
    linesOf(each.target.memberId).assignments.push(cancelledLine(each, known, ctx.timeZone))
  }
  for (const { memberId, line } of await stoppedLines(db, what.stopped, ctx)) linesOf(memberId).stopped.push(line)

  const accounts = await accountsOf(db, lines.keys(), congregationId)
  const told = new Map<number, PersonLines>()
  for (const [memberId, { assignments, stopped }] of lines) {
    const recipientId = accounts.get(memberId)
    if (recipientId == null) {
      logger.debug('cancelled notice skipped: no active linked account', { memberId, ...subject })
      continue
    }
    told.set(recipientId, {
      assignments,
      stopped: stopped.filter(line => !unheard.has(`${line.ruleId}:${recipientId}`)),
    })
  }
  const waiting = await waitingOf(db, subject, congregationId)
  for (const recipientId of new Set([...told.keys(), ...waiting.keys()])) {
    const notice = { subject, recipientId, lines: told.get(recipientId), held: waiting.get(recipientId) ?? [] }
    // One person's notice that fails is logged and undoes only itself, never the others'.
    await inSavepoint(db, () => tellOne(db, notice, ctx)).catch(err => {
      if (err instanceof SavepointLostError) throw err
      logger.error('cancelled notice failed', { err, congregationId, recipientId, ...subject })
    })
  }
}

interface HeldNotice {
  id: number
  told: CancelledNotice
}

/** The notices still waiting about the subject or one of its repetitions, by account. */
async function waitingOf(
  db: TransactionClient,
  subject: CancelledSubject,
  congregationId: number,
): Promise<Map<number, HeldNotice[]>> {
  const rows = await db.notificationEvent.findMany({
    where: {
      congregationId,
      type: PROGRAMME_ASSIGNMENT_TYPE.cancelled,
      status: 'pending',
      recipientId: { not: null },
      OR: [
        { entityType: subject.entityType, entityId: subject.entityId },
        { entityType: 'RecurrenceRule', entityId: { in: subject.rules } },
      ],
    },
    orderBy: { id: 'asc' },
    select: { id: true, recipientId: true, payload: true },
  })
  const held = new Map<number, HeldNotice[]>()
  for (const { id, recipientId, payload } of rows) {
    if (recipientId == null) continue
    held.set(recipientId, [...(held.get(recipientId) ?? []), { id, told: readCancelledPayload(payload) }])
  }
  return held
}

interface PersonLines {
  assignments: CancelledLine[]
  stopped: StoppedLine[]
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
  }
  return { ...line, date: known.get(keyOf(line)) ?? momentOf(event, timeZone) }
}

/**
 * One person's notice, with what those still waiting say: but for the repetitions of the subject, said anew when they stop
 * and no more when nobody is told of them. With nothing left to say, those waiting are cancelled.
 */
async function tellOne(
  db: TransactionClient,
  notice: { subject: CancelledSubject; recipientId: number; lines: PersonLines | undefined; held: HeldNotice[] },
  ctx: NoticeContext,
) {
  const { subject, recipientId, held } = notice
  const lines = notice.lines ?? { assignments: [], stopped: [] }
  const anew = new Set(subject.rules)
  const heldStops = held.flatMap(each => each.told.stopped)
  const kept = heldStops.filter(line => !anew.has(line.ruleId))
  const says = lines.assignments.length > 0 || lines.stopped.length > 0
  if (!says && kept.length === heldStops.length) return
  if (held.length > 0) {
    await db.notificationEvent.updateMany({
      where: { id: { in: held.map(each => each.id) }, congregationId: ctx.congregationId, status: 'pending' },
      data: { status: 'cancelled', processedAt: new Date() },
    })
  }
  const payload: CancelledNotice = {
    eventName: subject.eventName,
    stopped: [...kept, ...lines.stopped],
    assignments: [...held.flatMap(each => each.told.assignments), ...lines.assignments],
    link: '/board',
  }
  if (payload.stopped.length === 0 && payload.assignments.length === 0) return
  await notify(db, {
    type: PROGRAMME_ASSIGNMENT_TYPE.cancelled,
    entityType: subject.entityType,
    entityId: subject.entityId,
    congregationId: ctx.congregationId,
    recipientId,
    actorId: ctx.actorId,
    payload,
  })
}

/** The line of each person a stopped repetition names, with their duties in it. */
async function stoppedLines(
  db: TransactionClient,
  rules: StoppedRule[],
  ctx: NoticeContext,
): Promise<{ memberId: number; line: StoppedLine }[]> {
  const named = await namedIn(db, rules, ctx.congregationId)
  const today = dayOf(ctx.now, ctx.timeZone)
  return rules.flatMap(rule =>
    [...(named.get(rule.id) ?? [])].map(([memberId, duties]) => ({
      memberId,
      line: {
        ruleId: rule.id,
        when: whenOf(rule),
        duties,
        lastDay: rule.lastDay == null ? null : shortDay(rule.lastDay, today),
      },
    })),
  )
}

/** « chaque mercredi à 9:30 » */
function whenOf(rule: StoppedRule): string {
  const day = dayNameInSentence(rule.weekDay)
  return rule.wholeDays
    ? m.repetitions_notice_each_days({ day })
    : m.repetitions_notice_each({ day, start: rule.startTime })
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
  const where = { id: notice.id, congregationId, status: 'pending' }
  if (moves.length === 0) {
    await db.notificationEvent.updateMany({ where, data: { status: 'cancelled', processedAt: new Date() } })
    return
  }
  const payload = JSON.stringify({ ...JSON.parse(String(notice.payload)), moves })
  await db.notificationEvent.updateMany({ where, data: { payload } })
}

/**
 * Cancels the notices still waiting that name people in a repetition that is over, and answers whom they were to reach for
 * the first time (unheardOf): they are not told that it stops.
 */
async function forgetNotHeard(db: TransactionClient, stopped: StoppedRule[], ctx: NoticeContext): Promise<Set<string>> {
  const over = stopped.filter(rule => rule.over)
  if (over.length === 0) return new Set()
  const unheard = await unheardOf(db, over, ctx)
  await db.notificationEvent.updateMany({
    where: {
      congregationId: ctx.congregationId,
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      entityType: 'RecurrenceRule',
      entityId: { in: over.map(rule => rule.id) },
      status: 'pending',
    },
    data: { status: 'cancelled', processedAt: new Date() },
  })
  return unheard
}

/**
 * A repetition goes on after its last day, until another or with no end: whoever was about to be told that it stops is
 * told its new last day, or no longer. What else their notice says stays: the assignments that went, a change that never
 * takes place.
 */
export async function forgetStopped(
  db: TransactionClient,
  ruleIds: number[],
  lastDay: string | null,
  { congregationId, today }: { congregationId: number; today: string },
): Promise<void> {
  const waiting = await db.notificationEvent.findMany({
    where: { congregationId, type: PROGRAMME_ASSIGNMENT_TYPE.cancelled, status: 'pending' },
    select: { id: true, payload: true },
  })
  for (const notice of waiting) {
    const told = readCancelledPayload(notice.payload)
    const says = (line: StoppedLine) => line.lastDay != null && ruleIds.includes(line.ruleId)
    if (!told.stopped.some(says)) continue
    const stopped = told.stopped.flatMap(line => {
      if (!says(line)) return [line]
      return lastDay == null ? [] : [{ ...line, lastDay: shortDay(lastDay, today) }]
    })
    const where = { id: notice.id, congregationId, status: 'pending' }
    const data =
      stopped.length === 0 && told.assignments.length === 0
        ? { status: 'cancelled', processedAt: new Date() }
        : { payload: JSON.stringify({ ...told, stopped }) }
    await db.notificationEvent.updateMany({ where, data })
  }
}
