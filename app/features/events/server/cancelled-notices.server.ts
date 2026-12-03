import { dayNameInSentence } from '~/features/events/model/day-label'
import { type RuleAssignees, readRuleAssignees } from '~/features/events/model/rule-values'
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
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { shortDay } from '~/shared/utils/format-day'

const logger = createLogger('cancelled-notices')

// Who is told when events go with their published schedules, and when a repetition stops (D67, D78).

/** What the notice is about: its debounce key, so another inside the half hour adds to it. */
export interface CancelledSubject {
  entityType: 'RecurrenceRule' | 'EventTemplate'
  entityId: number
  eventName: string
}

/** A repetition that stops: on its last day, or before it ever took place (null). */
export interface StoppedRule {
  id: number
  weekDay: number
  startTime: string
  assignees: unknown
  wholeDays: boolean
  lastDay: string | null
}

interface NoticeContext {
  congregationId: number
  actorId: number
  timeZone: string
  today: string
}

type CancelledLine = CancelledNotice['assignments'][number]
type StoppedLine = CancelledNotice['stopped'][number]

const keyOf = (line: { itemId: number; role: string; room?: { name: string | null } | null }) =>
  `${line.itemId}:${line.role}:${line.room?.name ?? ''}`

/**
 * Tells each person once, in one notice (D78): their published assignments that go, and the repetition that no longer
 * names them, instead of its dates. A notice of theirs still waiting for the same subject is added to; one still waiting
 * that says an assignment moves says so no more, and the cancellation names the date its reader knows. Someone about to
 * be told of a repetition that never takes place is told nothing. A person with no active account is skipped.
 */
export async function tellCancelled(
  db: TransactionClient,
  subject: CancelledSubject,
  what: { assignments: CancelledAssignment[]; stopped: StoppedRule[] },
  ctx: NoticeContext,
): Promise<void> {
  const { congregationId } = ctx
  const known = await forgetMoves(db, what, congregationId)
  const unheard = await forgetNotHeard(db, what.stopped, congregationId)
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
  for (const [memberId, { assignments, stopped }] of lines) {
    const recipientId = accounts.get(memberId)
    if (recipientId == null) {
      logger.debug('cancelled notice skipped: no active linked account', { memberId, ...subject })
      continue
    }
    const heard = stopped.filter(line => !unheard.has(`${line.ruleId}:${recipientId}`))
    if (assignments.length === 0 && heard.length === 0) continue
    await tellOne(db, { subject, recipientId, lines: { assignments, stopped: heard } }, ctx)
  }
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

/** One person's notice, with what one still waiting for the same subject says; its repetitions said again are replaced. */
async function tellOne(
  db: TransactionClient,
  { subject, recipientId, lines }: { subject: CancelledSubject; recipientId: number; lines: PersonLines },
  ctx: NoticeContext,
) {
  const address = {
    type: PROGRAMME_ASSIGNMENT_TYPE.cancelled,
    entityType: subject.entityType,
    entityId: subject.entityId,
    congregationId: ctx.congregationId,
    recipientId,
  }
  const held = await db.notificationEvent.findFirst({
    where: { ...address, status: 'pending' },
    select: { payload: true },
  })
  const waiting = readCancelledPayload(held?.payload)
  const again = new Set(lines.stopped.map(line => line.ruleId))
  const payload: CancelledNotice = {
    eventName: subject.eventName,
    stopped: [...waiting.stopped.filter(line => !again.has(line.ruleId)), ...lines.stopped],
    assignments: [...waiting.assignments, ...lines.assignments],
    link: '/board',
  }
  await notify(db, { ...address, actorId: ctx.actorId, payload })
}

/** The line of each person a stopped repetition names, with their duties in it; only one where the same person is in two. */
async function stoppedLines(
  db: TransactionClient,
  rules: StoppedRule[],
  ctx: NoticeContext,
): Promise<{ memberId: number; line: StoppedLine }[]> {
  const held = rules.map(rule => ({ rule, assignees: readRuleAssignees(rule.assignees) }))
  const dutyIds = [...new Set(held.flatMap(each => Object.keys(each.assignees).map(Number)))]
  if (dutyIds.length === 0) return []
  const duties = await db.templateItem.findMany({
    where: { congregationId: ctx.congregationId, id: { in: dutyIds } },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true },
  })
  const told = new Set<number>()
  const lines: { memberId: number; line: StoppedLine }[] = []
  for (const { rule, assignees } of held) {
    for (const memberId of new Set(Object.values(assignees))) {
      // Named by the one that ends and by its change to come, which never takes place: the first says it.
      if (told.has(memberId)) continue
      told.add(memberId)
      const line = {
        ruleId: rule.id,
        when: whenOf(rule),
        duties: dutiesOf(duties, assignees, memberId),
        lastDay: rule.lastDay == null ? null : shortDay(rule.lastDay, ctx.today),
      }
      lines.push({ memberId, line })
    }
  }
  return lines
}

const dutiesOf = (duties: { id: number; name: string }[], assignees: RuleAssignees, memberId: number) =>
  duties
    .filter(duty => assignees[duty.id] === memberId)
    .map(duty => duty.name)
    .join(', ')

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
  what: { assignments: CancelledAssignment[]; stopped: StoppedRule[] },
  congregationId: number,
): Promise<Map<string, string>> {
  const gone = new Set(what.assignments.map(each => each.target.entityId))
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
 * Cancels the notices still waiting that name people in a repetition that never takes place, and answers whom: they are
 * not told that it does not.
 */
async function forgetNotHeard(
  db: TransactionClient,
  stopped: StoppedRule[],
  congregationId: number,
): Promise<Set<string>> {
  const ids = stopped.filter(rule => rule.lastDay == null).map(rule => rule.id)
  if (ids.length === 0) return new Set()
  const where = {
    congregationId,
    type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
    entityType: 'RecurrenceRule',
    entityId: { in: ids },
    status: 'pending',
  }
  const waiting = await db.notificationEvent.findMany({ where, select: { entityId: true, recipientId: true } })
  await db.notificationEvent.updateMany({ where, data: { status: 'cancelled', processedAt: new Date() } })
  return new Set(waiting.map(notice => `${notice.entityId}:${notice.recipientId}`))
}

/**
 * A repetition goes on after all: whoever was about to be told that it stops is no longer, the assignments that went
 * with their events apart.
 */
export async function forgetStopped(db: TransactionClient, ruleIds: number[], congregationId: number): Promise<void> {
  const waiting = await db.notificationEvent.findMany({
    where: { congregationId, type: PROGRAMME_ASSIGNMENT_TYPE.cancelled, status: 'pending' },
    select: { id: true, payload: true },
  })
  for (const notice of waiting) {
    const told = readCancelledPayload(notice.payload)
    const stopped = told.stopped.filter(line => !ruleIds.includes(line.ruleId))
    if (stopped.length === told.stopped.length) continue
    const where = { id: notice.id, congregationId, status: 'pending' }
    const data =
      stopped.length === 0 && told.assignments.length === 0
        ? { status: 'cancelled', processedAt: new Date() }
        : { payload: JSON.stringify({ ...told, stopped }) }
    await db.notificationEvent.updateMany({ where, data })
  }
}
