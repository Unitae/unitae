import { notify } from '~/features/notifications/index.server'
import { reminderMorning } from '~/features/territories/model/reminder-morning'
import { notificationRecipientFilter } from '~/shared/auth/permissions.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import { endOfDay, startOfDay } from '~/shared/utils/calendar-day'
import { TERRITORY_REMINDER_PAYLOAD, TERRITORY_REMINDER_TYPE } from './territory-reminder-notifications.server'

const logger = createLogger('territory-reminders')

/** Keyed on its due day as its id (`2026-12-24` gives `20261224`): one per person per due day. */
const REMINDER_ENTITY = 'TerritoryReminder'
/** Two runs of one congregation's morning (an old worker and a new one during a rollout) wait for each other. */
const REMINDER_LOCK = 1_000_009
const dayNumber = (day: string) => Number(day.replaceAll('-', ''))

/** How many reminders a run wrote, and how many it could not (the job then fails). */
export interface TerritoryRemindersRun {
  sent: number
  failed: number
}

const NONE: TerritoryRemindersRun = { sent: 0, failed: 0 }

interface DueTerritory {
  territoryId: number
  number: string
}

/**
 * A week before the day a territory is due back, from 09:00 in the congregation's zone: one notice to each holder
 * listing their territories due that day. Not a paused one (its due day moves when it resumes, and is then reminded
 * of), nor one given today: they just got it. A person reminded already of that due day is not reminded again,
 * whatever became of that reminder (a delivery that failed is not retried: the bell and the push may have gone), so
 * the hourly job may run as often as it likes. A due day moved since (extended, resumed) is reminded of again.
 */
export async function remindTerritoriesDue(
  db: TransactionClient,
  ctx: { congregationId: number; timeZone: string; now: Date },
): Promise<TerritoryRemindersRun> {
  const morning = reminderMorning(ctx.now, ctx.timeZone)
  if (morning == null) return NONE
  const { congregationId, timeZone } = ctx
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${REMINDER_LOCK}::int, ${congregationId}::int)`
  const due = await db.attribution.findMany({
    where: {
      congregationId,
      endDate: null,
      pausedAt: null,
      startDate: { lt: startOfDay(morning.today, timeZone) },
      lateDate: { gte: startOfDay(morning.dueDay, timeZone), lte: endOfDay(morning.dueDay, timeZone) },
    },
    orderBy: [{ lateDate: 'asc' }, { id: 'asc' }],
    select: { publisherId: true, territory: { select: { id: true, number: true } } },
  })
  if (due.length === 0) return NONE

  const accounts = await accountsOf(
    db,
    congregationId,
    due.map(each => each.publisherId),
  )
  const entityId = dayNumber(morning.dueDay)
  const reminded = await alreadyReminded(db, congregationId, entityId)

  const reminders = new Map<number, DueTerritory[]>()
  for (const each of due) {
    const account = accounts.get(each.publisherId)
    if (account == null || reminded.has(account)) continue
    const territories = reminders.get(account) ?? []
    territories.push({ territoryId: each.territory.id, number: each.territory.number })
    reminders.set(account, territories)
  }

  const run = { sent: 0, failed: 0 }
  for (const [recipientId, territories] of reminders) {
    const ok = await inSavepoint(db, async () => {
      const [only, ...others] = territories
      // Checked here, as the bell will read it: a payload it cannot read fails now, loudly, not at delivery.
      const payload = TERRITORY_REMINDER_PAYLOAD.parse({
        timeZone,
        dueDay: morning.dueDay,
        territories,
        link: others.length === 0 && only != null ? `/me/territories/${only.territoryId}` : '/me/territories',
      })
      await notify(db, {
        type: TERRITORY_REMINDER_TYPE,
        entityType: REMINDER_ENTITY,
        entityId,
        congregationId,
        recipientId,
        // Leaves with the next pass of the notices: written as a waiting notice so the day's next run finds it.
        leavesAt: ctx.now,
        payload,
      })
      return true
    }).catch(error => {
      if (error instanceof SavepointLostError) throw error
      logger.error('Territory reminder not written', {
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

/** The account a notice to each holder goes to, among those that may receive one: record → account. */
async function accountsOf(
  db: TransactionClient,
  congregationId: number,
  memberIds: number[],
): Promise<Map<number, number>> {
  const accounts = await db.userAccount.findMany({
    where: { memberId: { in: [...new Set(memberIds)] }, congregationId, ...notificationRecipientFilter },
    orderBy: { id: 'desc' },
    select: { id: true, memberId: true },
  })
  return new Map(accounts.flatMap(account => (account.memberId == null ? [] : [[account.memberId, account.id]])))
}

/** Who was reminded already of that due day, whatever became of the notice since. */
async function alreadyReminded(db: TransactionClient, congregationId: number, entityId: number): Promise<Set<number>> {
  const rows = await db.notificationEvent.findMany({
    where: { congregationId, type: TERRITORY_REMINDER_TYPE, entityType: REMINDER_ENTITY, entityId },
    select: { recipientId: true },
  })
  return new Set(rows.flatMap(row => (row.recipientId == null ? [] : [row.recipientId])))
}
