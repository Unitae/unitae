import { assignmentLines } from '~/features/events/model/part-rooms'
import { type RuleAssignees, readRuleAssignees } from '~/features/events/model/rule-values'
import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import { ASSIGNMENT_SELECT } from '~/features/events/server/event-status.server'
import { PROGRAMME_ASSIGNMENT_TYPE } from '~/features/events/server/notifications.server'
import { awaitingAssignedNotice } from '~/features/events/server/notify-assignment.server'
import { computeNotifyTargets, type NotifyTarget } from '~/features/events/server/release-notifications.server'
import { notificationRecipientFilter } from '~/shared/auth/permissions.server'
import { AuditAction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** One assignment a published schedule holds on an event that goes, whose person was told of it. */
export interface CancelledAssignment {
  target: NotifyTarget
  event: { id: number; startDate: Date; allDay: boolean }
}

/**
 * The assignments of the coming events given that their people were told of, in the events' order (D67): those of a
 * published schedule, but the duties of `own` — told with their repetition — and any whose first notice still waits. A
 * draft's people never heard of theirs, and an event gone by is nobody's news. Before the events are deleted.
 */
export async function cancelledAssignments(
  db: TransactionClient,
  eventIds: number[],
  ctx: { congregationId: number; now: Date; own: (event: { recurrenceRuleId: number | null }) => RuleAssignees },
): Promise<CancelledAssignment[]> {
  if (eventIds.length === 0) return []
  const { congregationId } = ctx
  const events = await db.event.findMany({
    where: { id: { in: eventIds }, congregationId, startDate: { gte: ctx.now } },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      startDate: true,
      allDay: true,
      recurrenceRuleId: true,
      schedules: {
        where: { status: ScheduleStatus.Published },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          kind: true,
          items: { select: { ...ASSIGNMENT_SELECT, templateItemId: true }, orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        },
      },
    },
  })
  const found = events.flatMap(event =>
    event.schedules.flatMap(schedule => {
      const duty = schedule.kind === ScheduleKind.Duty
      const own = ctx.own(event)
      const items = schedule.items.filter(
        item => !duty || item.templateItemId == null || own[item.templateItemId] !== item.assigneeId,
      )
      const targets = computeNotifyTargets(duty ? [] : assignmentLines(items), duty ? items : [])
      return targets.map(target => ({ target, event, scheduleId: schedule.id }))
    }),
  )
  const once = await publishedOnce(db, found, congregationId)
  const first = found.filter(each => once(each))
  const waiting = await awaitingAssignedNotice(
    db,
    congregationId,
    first.map(each => each.target),
  )
  return found
    .filter(each => !(once(each) && waiting(each.target)))
    .map(({ target, event }) => ({ target, event: { id: event.id, startDate: event.startDate, allDay: event.allDay } }))
}

/**
 * Whether a schedule was published once at most, by a person or the job: its people heard of their assignment from the
 * notice still waiting, or have not yet. Read from the audit trail, which no cleanup prunes (deleteSchedule's rule).
 */
async function publishedOnce(
  db: TransactionClient,
  found: { scheduleId: number; event: { id: number } }[],
  congregationId: number,
): Promise<(each: { scheduleId: number; event: { id: number } }) => boolean> {
  if (found.length === 0) return () => false
  const rows = await db.auditLog.findMany({
    where: {
      congregationId,
      OR: [
        {
          action: AuditAction.SchedulePublished,
          entityType: 'Schedule',
          entityId: { in: [...new Set(found.map(each => each.scheduleId))] },
        },
        {
          action: AuditAction.EventReleased,
          entityType: 'Event',
          entityId: { in: [...new Set(found.map(each => each.event.id))] },
        },
      ],
    },
    select: { entityType: true, entityId: true },
  })
  const times = new Map<string, number>()
  for (const row of rows) {
    const key = `${row.entityType}:${row.entityId}`
    times.set(key, (times.get(key) ?? 0) + 1)
  }
  return each => (times.get(`Schedule:${each.scheduleId}`) ?? 0) + (times.get(`Event:${each.event.id}`) ?? 0) <= 1
}

/** The active account of each person given: one without is never written to. */
export async function accountsOf(
  db: TransactionClient,
  memberIds: Iterable<number>,
  congregationId: number,
): Promise<Map<number, number>> {
  const ids = [...new Set(memberIds)]
  if (ids.length === 0) return new Map()
  const accounts = await db.userAccount.findMany({
    where: { memberId: { in: ids }, congregationId, ...notificationRecipientFilter },
    orderBy: { id: 'desc' },
    select: { id: true, memberId: true },
  })
  return new Map(accounts.flatMap(account => (account.memberId == null ? [] : [[account.memberId, account.id]])))
}

/** Each repetition's people with their duties in it, « Conducteur, Second conducteur »: one whose duty is gone is not named. */
export async function namedIn(
  db: TransactionClient,
  rules: readonly { id: number; assignees: unknown }[],
  congregationId: number,
): Promise<Map<number, Map<number, string>>> {
  const held = rules.map(rule => ({ id: rule.id, assignees: readRuleAssignees(rule.assignees) }))
  const dutyIds = [...new Set(held.flatMap(rule => Object.keys(rule.assignees).map(Number)))]
  const duties =
    dutyIds.length === 0
      ? []
      : await db.templateItem.findMany({
          where: { congregationId, id: { in: dutyIds } },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
          select: { id: true, name: true },
        })
  return new Map(
    held.map(rule => {
      const people = new Map<number, string>()
      for (const duty of duties) {
        const memberId = rule.assignees[duty.id]
        if (memberId == null) continue
        const others = people.get(memberId)
        people.set(memberId, others == null ? duty.name : `${others}, ${duty.name}`)
      }
      return [rule.id, people]
    }),
  )
}

/** How long sent notices are kept (the notifications' cleanup): one older than that leaves no trace. */
const SENT_KEPT_DAYS = 7

/**
 * Whom a repetition's notice is still to reach for the first time, as « rule:account »: one waits and none left before. Of
 * a repetition old enough for one to have left and been cleaned up since, nobody: told of a change they were told of,
 * rather than not at all.
 */
export async function unheardOf(
  db: TransactionClient,
  rules: readonly { id: number; createdAt: Date }[],
  { congregationId, now }: { congregationId: number; now: Date },
): Promise<Set<string>> {
  const since = now.getTime() - SENT_KEPT_DAYS * 86_400_000
  const ids = rules.filter(rule => rule.createdAt.getTime() >= since).map(rule => rule.id)
  if (ids.length === 0) return new Set()
  const notices = await db.notificationEvent.findMany({
    where: {
      congregationId,
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      entityType: 'RecurrenceRule',
      entityId: { in: ids },
      status: { in: ['pending', 'sent'] },
    },
    select: { entityId: true, recipientId: true, status: true },
  })
  const keyOf = (notice: { entityId: number; recipientId: number | null }) => `${notice.entityId}:${notice.recipientId}`
  const sent = new Set(notices.filter(notice => notice.status === 'sent').map(keyOf))
  return new Set(notices.map(keyOf).filter(key => !sent.has(key)))
}
