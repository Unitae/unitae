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
import { ASSIGNMENT_REMINDER_TYPE, REMINDER_PAYLOAD, type ReminderAssignment } from './reminder-notifications.server'

const logger = createLogger('assignment-reminders')

/**
 * A reminder is keyed on this entity type and the day it reminds of as its id (`dayNumber`: `2026-12-17` gives
 * `20261217`), so one person gets one per evening.
 */
const REMINDER_ENTITY = 'AssignmentReminder'
/** Two runs of one congregation's evening (an old worker and a new one during a rollout) wait for each other. */
const REMINDER_LOCK = 1_000_008
const dayNumber = (day: string) => Number(day.replaceAll('-', ''))

interface TomorrowsAssignment {
  target: NotifyTarget
  event: { id: number; name: string; startDate: Date; allDay: boolean; templateId: number | null }
}

/** How many people a run reminded, and for how many the reminder could not be written (the job then fails). */
export interface RemindersRun {
  sent: number
  failed: number
}

const NONE: RemindersRun = { sent: 0, failed: 0 }

/**
 * The evening before, from 18:00 in the congregation's zone: one notice to each person given an assignment tomorrow,
 * listing them, of published schedules only. A duty a group holds is left out: its overseer and assistant get no
 * reminder for it yet. So is an assignment its person was told of today: they just heard. A person reminded already
 * this evening is not reminded again, whatever became of that reminder (a delivery that failed is not retried: the
 * bell and the push may have gone), so the hourly job may run as often as it likes.
 */
export async function remindTomorrowsAssignments(
  db: TransactionClient,
  ctx: { congregationId: number; timeZone: string; now: Date },
): Promise<RemindersRun> {
  const evening = reminderEvening(ctx.now, ctx.timeZone)
  if (evening == null) return NONE
  const { congregationId } = ctx
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${REMINDER_LOCK}::int, ${congregationId}::int)`
  const found = await tomorrowsAssignments(db, congregationId, evening.tomorrow, ctx.timeZone)
  if (found.length === 0) return NONE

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

  const run = { sent: 0, failed: 0 }
  for (const [recipientId, assignments] of byAccount) {
    const first = assignments[0]
    const ok = await inSavepoint(db, async () => {
      // A resolver of its own: one that failed for a person (it keeps what it read) never fails the next.
      const link = await programmeLinkResolver(db, congregationId)(first.event, first.target.entityId)
      // Checked here, as the bell will read it: a payload it cannot read fails now, loudly, not at delivery, where the
      // reminder, counted as sent, would never be written again.
      const payload = REMINDER_PAYLOAD.parse({
        timeZone: ctx.timeZone,
        assignments: assignments.map(reminderLine),
        link,
      })
      await notify(db, {
        type: ASSIGNMENT_REMINDER_TYPE,
        entityType: REMINDER_ENTITY,
        entityId,
        congregationId,
        recipientId,
        // Leaves with the next pass of the notices, a few minutes at most: written as a waiting notice so the evening's
        // next run finds it and reminds nobody twice.
        leavesAt: ctx.now,
        payload,
      })
      return true
    }).catch(error => {
      if (error instanceof SavepointLostError) throw error
      logger.error('Assignment reminder not written', {
        congregationId,
        recipientId,
        error,
        cause: error instanceof Error ? error.cause : undefined,
      })
      return false
    })
    if (ok) run.sent++
    else run.failed++
  }
  return run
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

/** The items whose person was told of them since the day began (an `assigned` notice sent or waiting): `item:account`. */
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
