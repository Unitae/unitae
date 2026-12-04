import { dayNameInSentence } from '~/features/events/model/day-label'
import { assignmentLines } from '~/features/events/model/part-rooms'
import { type RuleAssignees, readRuleAssignees } from '~/features/events/model/rule-values'
import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import {
  type MovedAssignment,
  PROGRAMME_ASSIGNMENT_TYPE,
  readMovedPayload,
} from '~/features/events/server/notifications.server'
import { assignmentKey } from '~/features/events/server/published-assignments.queries'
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

// Who a repetition's change tells that it moved their published assignments (D67). Those it gives or takes away are told
// as a publication, or one event's change, tells them (publication-notices.server).

interface NoticeContext {
  congregationId: number
  actorId: number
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
 * from the date each had to the one it has. A draft schedule's people are not told, nor anyone of an assignment they are
 * just told they have (`newly`, tellChangedHands), at its new date. A change made again before the notice leaves adds to
 * it, from the date its reader knows; one put back as it was is no longer in it.
 */
export async function tellMoved(
  db: TransactionClient,
  ruleId: number,
  moved: MovedEvent[],
  ctx: NoticeContext & { timeZone: string; newly: ReadonlySet<string> },
): Promise<void> {
  if (moved.length === 0) return
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId: ctx.congregationId },
    select: {
      weekDay: true,
      startTime: true,
      validFrom: true,
      name: true,
      eventKind: { select: { name: true, wholeDays: true } },
    },
  })
  if (rule == null) return
  const byPerson = await movedAssignments(db, moved, ctx)
  for (const [memberId, entries] of byPerson) {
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
    // Not heard of yet: their first notice still waits, and leaves with the new date instead.
    const unheard = await redateUnheard(db, account.id, entries, ctx)
    const moves = entries.filter(entry => !unheard.has(entry)).map(entry => entry.move)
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

/** One moved assignment, and when its event now starts. */
interface MovedEntry {
  move: MovedAssignment
  startDate: Date
}

/**
 * The moved assignments whose first notice still waits: it is rewritten with the new date, and no move is told of them.
 * Matched by item, person and role, as the notice was written.
 */
async function redateUnheard(
  db: TransactionClient,
  recipientId: number,
  entries: MovedEntry[],
  ctx: { congregationId: number; timeZone: string },
): Promise<Set<MovedEntry>> {
  const waiting = await db.notificationEvent.findMany({
    where: {
      congregationId: ctx.congregationId,
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      entityType: 'Item',
      entityId: { in: entries.map(entry => entry.move.itemId) },
      recipientId,
      status: 'pending',
    },
    select: { id: true, entityId: true, payload: true },
  })
  const unheard = new Set<MovedEntry>()
  for (const notice of waiting) {
    const payload = JSON.parse(String(notice.payload)) as { role?: string; room?: { name: string | null } | null }
    const entry = entries.find(
      each =>
        each.move.itemId === notice.entityId &&
        each.move.role === payload.role &&
        (each.move.room?.name ?? null) === (payload.room?.name ?? null),
    )
    if (entry == null) continue
    unheard.add(entry)
    const eventDate = formatEventDate(entry.startDate, ctx.timeZone, getLocale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
    await db.notificationEvent.updateMany({
      where: { id: notice.id, congregationId: ctx.congregationId, status: 'pending' },
      data: { payload: JSON.stringify({ ...payload, eventDate, startsAt: entry.startDate.toISOString() }) },
    })
  }
  return unheard
}

/** Each person's moved assignments in published schedules, in their events' order, but those they are just told they have. */
async function movedAssignments(
  db: TransactionClient,
  moved: MovedEvent[],
  ctx: { congregationId: number; timeZone: string; newly: ReadonlySet<string> },
): Promise<Map<number, MovedEntry[]>> {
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
          items: { select: ASSIGNMENT_SELECT, orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        },
      },
    },
  })
  const byPerson = new Map<number, MovedEntry[]>()
  for (const event of events) {
    const was = before.get(event.id)
    if (was == null) continue
    for (const schedule of event.schedules) {
      const duty = schedule.kind === ScheduleKind.Duty
      const targets = computeNotifyTargets(duty ? [] : assignmentLines(schedule.items), duty ? schedule.items : [])
      for (const target of targets) {
        if (ctx.newly.has(assignmentKey(target))) continue
        byPerson.set(target.memberId, [
          ...(byPerson.get(target.memberId) ?? []),
          {
            startDate: event.startDate,
            move: {
              itemId: target.entityId,
              assignmentName: target.assignmentName,
              ...(target.room != null && { room: target.room }),
              role: target.role,
              ...(target.group != null && { group: target.group }),
              before: momentOf(was, ctx.timeZone),
              after: momentOf(event, ctx.timeZone),
            },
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
