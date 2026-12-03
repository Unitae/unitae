import { dayNameInSentence } from '~/features/events/model/day-label'
import { assignmentLines } from '~/features/events/model/part-rooms'
import { type RuleAssignees, readRuleAssignees } from '~/features/events/model/rule-values'
import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import {
  type MovedAssignment,
  PROGRAMME_ASSIGNMENT_TYPE,
  readMovedPayload,
} from '~/features/events/server/notifications.server'
import { ASSIGNMENT_SELECT, computeNotifyTargets } from '~/features/events/server/release-notifications.server'
import { notify } from '~/features/notifications/index.server'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { notificationRecipientFilter } from '~/shared/auth/permissions.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { formatEventDate } from '~/shared/utils/event-time'
import { shortDay } from '~/shared/utils/format-day'

const logger = createLogger('repetition-notices')

// Who a repetition's save tells: the people it names, once (D72), and those whose published assignments it moved (D67).

interface NoticeContext {
  congregationId: number
  actorId: number
}

/**
 * Tells each person the repetition now names in a duty and did not name before (D72): the assignment notice, worded for
 * a repetition (« chaque mercredi à 9:30, à partir du 9 déc. »), once per person with all their duties in it: a later
 * notice replaces one still waiting, so it says everything. Someone it no longer names is not told (D76), and no longer
 * will be if they were about to. Its events created later tell nobody. A person with no active account is skipped, as
 * every assignment notice does.
 */
export async function tellNamed(
  db: TransactionClient,
  ruleId: number,
  before: RuleAssignees,
  ctx: NoticeContext,
): Promise<void> {
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId: ctx.congregationId },
    select: {
      weekDay: true,
      startTime: true,
      validFrom: true,
      name: true,
      assignees: true,
      eventKind: { select: { name: true, wholeDays: true } },
    },
  })
  if (rule == null) return
  const assignees = readRuleAssignees(rule.assignees)
  await forgetNamed(db, ruleId, new Set(Object.values(assignees)), ctx)
  const told = new Set(
    Object.entries(assignees).flatMap(([dutyId, memberId]) => (before[Number(dutyId)] === memberId ? [] : [memberId])),
  )
  if (told.size === 0) return
  const duties = await db.templateItem.findMany({
    where: { congregationId: ctx.congregationId, id: { in: Object.keys(assignees).map(Number) } },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true },
  })
  for (const memberId of told) {
    const account = await db.userAccount.findFirst({
      where: { memberId, congregationId: ctx.congregationId, ...notificationRecipientFilter },
      select: { id: true },
    })
    if (account == null) {
      logger.debug('repetition notice skipped: no active linked account', { memberId, ruleId })
      continue
    }
    await notify(db, {
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      entityType: 'RecurrenceRule',
      entityId: ruleId,
      congregationId: ctx.congregationId,
      recipientId: account.id,
      actorId: ctx.actorId,
      payload: {
        // No event yet: the repetition's own id, which the notice reads nowhere but its shape.
        eventId: ruleId,
        eventName: rule.name ?? rule.eventKind.name,
        eventDate: whenOf(rule),
        assignmentName: duties
          .filter(duty => assignees[duty.id] === memberId)
          .map(duty => duty.name)
          .join(', '),
        role: 'servant',
        link: '/board',
      },
    })
  }
}

/** Cancels the notices still waiting for people the repetition no longer names. */
async function forgetNamed(db: TransactionClient, ruleId: number, named: Set<number>, ctx: NoticeContext) {
  const waiting = await db.notificationEvent.findMany({
    where: {
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      entityType: 'RecurrenceRule',
      entityId: ruleId,
      congregationId: ctx.congregationId,
      status: 'pending',
      recipientId: { not: null },
    },
    select: { id: true, recipientId: true },
  })
  if (waiting.length === 0) return
  const accounts = await db.userAccount.findMany({
    where: { congregationId: ctx.congregationId, id: { in: waiting.flatMap(notice => notice.recipientId ?? []) } },
    select: { id: true, memberId: true },
  })
  const kept = new Set(accounts.filter(each => each.memberId != null && named.has(each.memberId)).map(each => each.id))
  const gone = waiting.filter(notice => notice.recipientId != null && !kept.has(notice.recipientId))
  if (gone.length === 0) return
  await db.notificationEvent.updateMany({
    where: { id: { in: gone.map(notice => notice.id) }, congregationId: ctx.congregationId, status: 'pending' },
    data: { status: 'cancelled', processedAt: new Date() },
  })
}

/** « chaque mercredi à 9:30, à partir du 9 déc. » */
function whenOf(rule: { weekDay: number; startTime: string; validFrom: string; eventKind: { wholeDays: boolean } }) {
  const day = dayNameInSentence(rule.weekDay)
  const from = shortDay(rule.validFrom, rule.validFrom)
  return rule.eventKind.wholeDays
    ? m.repetitions_notice_when_days({ day, from })
    : m.repetitions_notice_when({ day, start: rule.startTime, from })
}

/** An event a change moved: its dates before. Its dates after, and who holds what, are read from it. */
export interface MovedEvent {
  id: number
  startDate: Date
  endDate: Date
  allDay: boolean
}

/**
 * Tells each person whose published assignments a change of the repetition moved (D67), in one notice listing them all,
 * from the date each had to the one it has. A draft schedule's people are not told, nor, when they are told about the
 * repetition (`namedTold`, tellNamed), a duty's person the repetition itself names. A change made again before the notice leaves adds to it,
 * from the date its reader knows; one put back as it was is no longer in it.
 */
export async function tellMoved(
  db: TransactionClient,
  ruleId: number,
  moved: MovedEvent[],
  ctx: NoticeContext & { timeZone: string; namedTold: boolean },
): Promise<void> {
  if (moved.length === 0) return
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId: ctx.congregationId },
    select: {
      weekDay: true,
      startTime: true,
      validFrom: true,
      name: true,
      assignees: true,
      eventKind: { select: { name: true, wholeDays: true } },
    },
  })
  if (rule == null) return
  const byPerson = await movedAssignments(db, moved, ctx.namedTold ? readRuleAssignees(rule.assignees) : {}, ctx)
  for (const [memberId, moves] of byPerson) {
    const account = await db.userAccount.findFirst({
      where: { memberId, congregationId: ctx.congregationId, ...notificationRecipientFilter },
      select: { id: true },
    })
    if (account == null) {
      logger.debug('moved notice skipped: no active linked account', { memberId, ruleId })
      continue
    }
    const address = {
      type: PROGRAMME_ASSIGNMENT_TYPE.moved,
      entityType: 'RecurrenceRule',
      entityId: ruleId,
      congregationId: ctx.congregationId,
      recipientId: account.id,
    }
    const waiting = await db.notificationEvent.findFirst({
      where: { ...address, status: 'pending' },
      select: { id: true, payload: true },
    })
    const told = withWaiting(moves, readMovedPayload(waiting?.payload))
    if (told.length === 0) {
      // Back where its reader knows it: nothing to tell any more.
      if (waiting != null) {
        await db.notificationEvent.updateMany({
          where: { id: waiting.id, congregationId: ctx.congregationId, status: 'pending' },
          data: { status: 'cancelled', processedAt: new Date() },
        })
      }
      continue
    }
    await notify(db, {
      ...address,
      actorId: ctx.actorId,
      payload: {
        eventName: rule.name ?? rule.eventKind.name,
        eventDate: whenOf(rule),
        moves: told,
        link: '/board',
      },
    })
  }
}

/** Each person's moved assignments in published schedules, in their events' order, but the repetition's own people's. */
async function movedAssignments(
  db: TransactionClient,
  moved: MovedEvent[],
  own: RuleAssignees,
  ctx: { congregationId: number; timeZone: string },
): Promise<Map<number, MovedAssignment[]>> {
  const before = new Map(moved.map(event => [event.id, event]))
  const events = await db.event.findMany({
    where: { id: { in: [...before.keys()] }, congregationId: ctx.congregationId },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      startDate: true,
      allDay: true,
      schedules: {
        where: { status: ScheduleStatus.Published },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: {
          kind: true,
          items: { select: { ...ASSIGNMENT_SELECT, templateItemId: true }, orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        },
      },
    },
  })
  const byPerson = new Map<number, MovedAssignment[]>()
  for (const event of events) {
    const was = before.get(event.id)
    if (was == null) continue
    for (const schedule of event.schedules) {
      const duty = schedule.kind === ScheduleKind.Duty
      const items = schedule.items.filter(
        item => !duty || item.templateItemId == null || own[item.templateItemId] !== item.assigneeId,
      )
      for (const target of computeNotifyTargets(duty ? [] : assignmentLines(items), duty ? items : [])) {
        byPerson.set(target.memberId, [
          ...(byPerson.get(target.memberId) ?? []),
          {
            itemId: target.entityId,
            assignmentName: target.assignmentName,
            ...(target.room != null && { room: target.room }),
            role: target.role,
            ...(target.group != null && { group: target.group }),
            before: momentOf(was, ctx.timeZone),
            after: momentOf(event, ctx.timeZone),
          },
        ])
      }
    }
  }
  return byPerson
}

/** The moves told with those a waiting notice holds: each from the date its reader knows, none that came back to it. */
function withWaiting(moves: MovedAssignment[], waiting: MovedAssignment[]): MovedAssignment[] {
  const key = (move: MovedAssignment) => `${move.itemId}:${move.role}:${move.room?.name ?? ''}`
  const known = new Map(waiting.map(move => [key(move), move]))
  const merged = moves.map(move => ({ ...move, before: known.get(key(move))?.before ?? move.before }))
  const again = new Set(moves.map(key))
  return [...waiting.filter(move => !again.has(key(move))), ...merged].filter(move => move.before !== move.after)
}

/** « jeu. 10 déc. 19:00 », or the day alone for whole days. */
export function momentOf(event: { startDate: Date; allDay: boolean }, timeZone: string): string {
  const day = formatEventDate(event.startDate, timeZone, undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
  if (event.allDay) return day
  const time = event.startDate.toLocaleTimeString(getLocale(), { timeZone, hour: '2-digit', minute: '2-digit' })
  return `${day} ${time}`
}
