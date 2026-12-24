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
import {
  ASSIGNMENT_REMINDER_TYPE,
  GROUP_DUTY_REMINDER_TYPE,
  REMINDER_PAYLOAD,
  type ReminderAssignment,
} from './reminder-notifications.server'

const logger = createLogger('assignment-reminders')

/**
 * The two reminders: of one's own assignments, and of a group's duties to its overseer and assistant, each its own type
 * and choice. Each is keyed on its entity type and the day it reminds of as its id (`dayNumber`: `2026-12-17` gives
 * `20261217`), so one person gets one of each per evening.
 */
const KINDS = {
  own: { type: ASSIGNMENT_REMINDER_TYPE, entity: 'AssignmentReminder' },
  group: { type: GROUP_DUTY_REMINDER_TYPE, entity: 'GroupDutyReminder' },
} as const
type ReminderKind = (typeof KINDS)[keyof typeof KINDS]
/** Two runs of one congregation's evening (an old worker and a new one during a rollout) wait for each other. */
const REMINDER_LOCK = 1_000_008
const dayNumber = (day: string) => Number(day.replaceAll('-', ''))

interface TomorrowsAssignment {
  target: NotifyTarget
  event: { id: number; name: string; startDate: Date; allDay: boolean; templateId: number | null }
}

/**
 * How many reminders a run wrote (a person may get one of each kind), and how many it could not (the job then fails).
 */
export interface RemindersRun {
  sent: number
  failed: number
}

const NONE: RemindersRun = { sent: 0, failed: 0 }

/**
 * The evening before, from 18:00 in the congregation's zone, of published schedules only: one notice to each person
 * given an assignment tomorrow, listing them; and one to each overseer and assistant of a group holding a duty
 * tomorrow, listing the duties of the groups they lead (whoever leads the group that evening). An assignment its
 * person was told of today is left out: they just heard. A person
 * reminded already this evening is not reminded again of the same kind, whatever became of that reminder (a delivery
 * that failed is not retried: the bell and the push may have gone), so the hourly job may run as often as it likes.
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

  const reminders = new Map<string, { kind: ReminderKind; recipientId: number; assignments: TomorrowsAssignment[] }>()
  for (const each of found) {
    const account = accounts.get(each.target.memberId)
    if (account == null) continue
    const kind = each.target.group == null ? KINDS.own : KINDS.group
    const key = `${kind.type}:${account}`
    if (reminded.has(key) || told.has(`${each.target.entityId}:${account}`)) continue
    const reminder = reminders.get(key) ?? { kind, recipientId: account, assignments: [] }
    reminder.assignments.push(each)
    reminders.set(key, reminder)
  }

  const run = { sent: 0, failed: 0 }
  for (const { kind, recipientId, assignments } of reminders.values()) {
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
      // Leaves with the next pass of the notices, a few minutes at most: written as a waiting notice so the evening's
      // next run finds it and reminds nobody twice. False when not written: counted failed.
      return notify(db, {
        type: kind.type,
        entityType: kind.entity,
        entityId,
        congregationId,
        recipientId,
        leavesAt: ctx.now,
        payload,
      })
    }).catch(error => {
      if (error instanceof SavepointLostError) throw error
      logger.error('Assignment reminder not written', {
        type: kind.type,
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
    ...(target.group != null && { group: target.group }),
    itemId: target.entityId,
  }
}

/** The assignments of a day's events, a group's duties included, in published schedules, in the events' order. */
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
      return computeNotifyTargets(duty ? [] : assignmentLines(schedule.items), duty ? schedule.items : []).map(
        target => ({ target, event }),
      )
    }),
  )
}

/** Who was reminded already of that day, of either kind, whatever became of the notice since: `type:account`. */
async function alreadyReminded(db: TransactionClient, congregationId: number, entityId: number): Promise<Set<string>> {
  const kinds = Object.values(KINDS)
  const rows = await db.notificationEvent.findMany({
    where: {
      congregationId,
      OR: kinds.map(kind => ({ type: kind.type, entityType: kind.entity })),
      entityId,
    },
    select: { type: true, recipientId: true },
  })
  return new Set(rows.flatMap(row => (row.recipientId == null ? [] : [`${row.type}:${row.recipientId}`])))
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
