import { programmeLinkResolver } from '~/features/display-board/index.server'
import { assignmentLines } from '~/features/events/model/part-rooms'
import { reminderEvening } from '~/features/events/model/reminder-evening'
import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import { notify } from '~/features/notifications/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import { endOfDay, startOfDay } from '~/shared/utils/calendar-day'
import { accountsOf } from './cancelled-assignments.queries'
import { PROGRAMME_ASSIGNMENT_TYPE } from './notifications.server'
import { ASSIGNMENT_SELECT, computeNotifyTargets, type NotifyTarget } from './release-notifications.server'
import { ASSIGNMENT_REMINDER_TYPE, type ReminderAssignment } from './reminder-notifications.server'

const logger = createLogger('assignment-reminders')

/** What a reminder is keyed on: the day it reminds of, so one person gets one per evening (`20261217`). */
const REMINDER_ENTITY = 'AssignmentReminder'
const dayNumber = (day: string) => Number(day.replaceAll('-', ''))

interface TomorrowsAssignment {
  target: NotifyTarget
  event: { id: number; name: string; startDate: Date; allDay: boolean; templateId: number | null }
}

/**
 * The evening before, from 18:00 in the congregation's zone: one notice to each person given an assignment tomorrow,
 * listing them, of published schedules only. A duty a group holds is left out (its overseer's reminder is another
 * type), and so is an assignment its person was told of today: they just heard. A person reminded already this
 * evening is not reminded again, so the hourly job may run as often as it likes. Gives how many were reminded.
 */
export async function remindTomorrowsAssignments(
  db: TransactionClient,
  ctx: { congregationId: number; timeZone: string; now: Date },
): Promise<number> {
  const evening = reminderEvening(ctx.now, ctx.timeZone)
  if (evening == null) return 0
  const { congregationId } = ctx
  const found = await tomorrowsAssignments(db, congregationId, evening.tomorrow, ctx.timeZone)
  if (found.length === 0) return 0

  const accounts = await accountsOf(
    db,
    found.map(each => each.target.memberId),
    congregationId,
  )
  const entityId = dayNumber(evening.tomorrow)
  const reminded = await alreadyReminded(db, congregationId, entityId)
  const told = await toldSince(db, congregationId, found, evening.todayStarts)

  const byAccount = new Map<number, TomorrowsAssignment[]>()
  for (const each of found) {
    const account = accounts.get(each.target.memberId)
    if (account == null || reminded.has(account) || told.has(`${each.target.entityId}:${account}`)) continue
    byAccount.set(account, [...(byAccount.get(account) ?? []), each])
  }

  const linkOf = programmeLinkResolver(db, congregationId)
  let sent = 0
  for (const [recipientId, assignments] of byAccount) {
    const first = assignments[0]
    const ok = await inSavepoint(db, async () => {
      await notify(db, {
        type: ASSIGNMENT_REMINDER_TYPE,
        entityType: REMINDER_ENTITY,
        entityId,
        congregationId,
        recipientId,
        // Leaves with the next pass of the notices, a few minutes at most: written as a waiting notice so the evening's
        // next run finds it and reminds nobody twice.
        leavesAt: ctx.now,
        payload: {
          timeZone: ctx.timeZone,
          assignments: assignments.map(reminderLine),
          link: await linkOf(first.event, first.target.entityId),
        },
      })
      return true
    }).catch(error => {
      if (error instanceof SavepointLostError) throw error
      logger.error('Assignment reminder not written', { congregationId, recipientId, error })
      return false
    })
    if (ok) sent++
  }
  return sent
}

function reminderLine({ target, event }: TomorrowsAssignment): ReminderAssignment {
  return {
    eventId: event.id,
    eventName: event.name,
    startsAt: event.startDate.toISOString(),
    allDay: event.allDay,
    assignmentName: target.assignmentName,
    ...(target.room != null && { room: target.room }),
    role: target.role,
  }
}

/** Each person's own assignments of a day's events, in published schedules, in the order of the events. */
async function tomorrowsAssignments(
  db: TransactionClient,
  congregationId: number,
  day: string,
  timeZone: string,
): Promise<TomorrowsAssignment[]> {
  const events = await db.event.findMany({
    where: { congregationId, startDate: { gte: startOfDay(day, timeZone), lte: endOfDay(day, timeZone) } },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      startDate: true,
      allDay: true,
      templateId: true,
      schedules: {
        where: { status: ScheduleStatus.Published },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { kind: true, items: { select: ASSIGNMENT_SELECT, orderBy: [{ order: 'asc' }, { id: 'asc' }] } },
      },
    },
  })
  return events.flatMap(({ schedules, ...event }) =>
    schedules.flatMap(schedule => {
      const duty = schedule.kind === ScheduleKind.Duty
      return computeNotifyTargets(duty ? [] : assignmentLines(schedule.items), duty ? schedule.items : [])
        .filter(target => target.group == null)
        .map(target => ({ target, event }))
    }),
  )
}

/** The accounts already reminded of that day, whatever became of the notice since. */
async function alreadyReminded(db: TransactionClient, congregationId: number, entityId: number): Promise<Set<number>> {
  const rows = await db.notificationEvent.findMany({
    where: { congregationId, type: ASSIGNMENT_REMINDER_TYPE, entityType: REMINDER_ENTITY, entityId },
    select: { recipientId: true },
  })
  return new Set(rows.flatMap(row => (row.recipientId == null ? [] : [row.recipientId])))
}

/** The items whose person was told « assigned » since the day began, sent or still waiting: `item:account`. */
async function toldSince(
  db: TransactionClient,
  congregationId: number,
  found: TomorrowsAssignment[],
  since: Date,
): Promise<Set<string>> {
  const rows = await db.notificationEvent.findMany({
    where: {
      congregationId,
      type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
      status: { in: ['pending', 'sent'] },
      entityType: 'Item',
      entityId: { in: [...new Set(found.map(each => each.target.entityId))] },
      createdAt: { gte: since },
    },
    select: { entityId: true, recipientId: true },
  })
  return new Set(rows.map(row => `${row.entityId}:${row.recipientId}`))
}
