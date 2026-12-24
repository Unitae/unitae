import { notify } from '~/features/notifications/index.server'
import { DAYS_BEFORE_DUE, type ReminderMorning, reminderMorning } from '~/features/territories/model/reminder-morning'
import { notificationRecipientFilter } from '~/shared/auth/permissions.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import { addDays } from '~/shared/utils/calendar-day'
import { formatLocalDate, parseLocalDate, startOfNextDay } from '~/shared/utils/date.server'
import { TERRITORY_REMINDER_PAYLOAD, TERRITORY_REMINDER_TYPE } from './territory-reminder-notifications.server'

const logger = createLogger('territory-reminders')

/** Keyed per holder on the due day as its id (`2026-12-24` gives `20261224`). */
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

interface Reminder {
  recipientId: number
  dueDay: string
  territories: DueTerritory[]
  /** One of them not reminded of yet for that day. */
  news: boolean
}

/**
 * From 09:00 in the congregation's zone, each holder of a territory due back within a week (from tomorrow to a week
 * from today, the due day as My territories shows it) gets one notice per due day, listing their territories due that
 * day. Most are reminded on the morning a week before; one whose due day moved closer since, or that a worker down that
 * day missed, on the next morning. A territory is reminded of once per due day: a holder reminded already gets a new
 * notice only for one that joined that day since (it lists them all). A due day moved since (extended, resumed) is a
 * new day to remind of. Left out: a paused territory (its due day moves when it resumes), one a campaign returns on its
 * own before its due day, one given less than a week before its due day (they just got it), one returned. A
 * delivery that failed is not retried: the bell and the push may have gone.
 */
export async function remindTerritoriesDue(
  db: TransactionClient,
  ctx: { congregationId: number; timeZone: string; now: Date },
): Promise<TerritoryRemindersRun> {
  const morning = reminderMorning(ctx.now, ctx.timeZone)
  if (morning == null) return NONE
  const { congregationId, timeZone } = ctx
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${REMINDER_LOCK}::int, ${congregationId}::int)`
  const due = await dueWithinTheWeek(db, congregationId, morning)
  if (due.length === 0) return NONE

  const accounts = await accountsOf(
    db,
    congregationId,
    due.map(each => each.publisherId),
  )
  const reminded = await remindedOf(
    db,
    congregationId,
    due.map(each => each.dueDay),
  )
  const reminders = new Map<string, Reminder>()
  let withoutAccount = 0
  for (const each of due) {
    const recipientId = accounts.get(each.publisherId)
    if (recipientId == null) {
      withoutAccount++
      continue
    }
    const key = `${recipientId}:${each.dueDay}`
    const reminder = reminders.get(key) ?? { recipientId, dueDay: each.dueDay, territories: [], news: false }
    reminder.territories.push(each.territory)
    reminder.news ||= !reminded.get(key)?.has(each.territory.territoryId)
    reminders.set(key, reminder)
  }

  const run = { sent: 0, failed: 0 }
  for (const reminder of reminders.values()) {
    if (!reminder.news) continue
    const ok = await remind(db, congregationId, timeZone, ctx.now, reminder)
    if (ok) run.sent++
    else run.failed++
  }
  // Said each morning something is due: a congregation whose holders never get one shows as such, not as quiet.
  logger.info('Territory reminders', { congregationId, due: due.length, withoutAccount, ...run })
  return run
}

function remind(
  db: TransactionClient,
  congregationId: number,
  timeZone: string,
  now: Date,
  { recipientId, dueDay, territories }: Reminder,
): Promise<boolean> {
  return inSavepoint(db, async () => {
    const [only, ...others] = territories
    // Checked here, as the bell will read it: a payload it cannot read fails now, loudly, not at delivery.
    const payload = TERRITORY_REMINDER_PAYLOAD.parse({
      timeZone,
      dueDay,
      territories,
      link: others.length === 0 && only != null ? `/me/territories/${only.territoryId}` : '/me/territories',
    })
    // Leaves with the next pass of the notices: written as a waiting notice so the day's next run finds it. False when
    // the notice was not written: counted failed.
    return await notify(db, {
      type: TERRITORY_REMINDER_TYPE,
      entityType: REMINDER_ENTITY,
      entityId: dayNumber(dueDay),
      congregationId,
      recipientId,
      leavesAt: now,
      payload,
    })
  }).catch(error => {
    if (error instanceof SavepointLostError) throw error
    logger.error('Territory reminder not written', {
      congregationId,
      recipientId,
      dueDay,
      error,
      cause: error instanceof Error ? error.cause : undefined,
    })
    return false
  })
}

/**
 * The open territories due from tomorrow to the morning's last day, in the zone, held a week at least before their
 * reminder's morning. A loan's start and due day are written as the days entered, at the server's midnight
 * (`parseLocalDate`; a lifted pause moves the due day by whole hours from there), so both are read back as such:
 * read in the congregation's zone, a day written so falls on the day before west of the server.
 */
async function dueWithinTheWeek(db: TransactionClient, congregationId: number, morning: ReminderMorning) {
  const rows = await db.attribution.findMany({
    where: {
      congregationId,
      endDate: null,
      pausedAt: null,
      lateDate: { gte: parseLocalDate(addDays(morning.today, 1)), lt: startOfNextDay(parseLocalDate(morning.until)) },
    },
    orderBy: [{ lateDate: 'asc' }, { id: 'asc' }],
    select: {
      publisherId: true,
      startDate: true,
      lateDate: true,
      territory: { select: { id: true, number: true } },
      campaign: { select: { endCloseCampaign: true, endDate: true } },
    },
  })
  return rows.flatMap(row => {
    const dueDay = formatLocalDate(row.lateDate)
    if (formatLocalDate(row.startDate) >= addDays(dueDay, -DAYS_BEFORE_DUE)) return []
    if (returnedByItsCampaign(row)) return []
    return [
      {
        publisherId: row.publisherId,
        dueDay,
        territory: { territoryId: row.territory.id, number: row.territory.number },
      },
    ]
  })
}

/**
 * A campaign that returns its territories on its own (`endCloseCampaign`) takes them back the day after its last day:
 * a loan due after that day has nothing left to return. One due by then (its due day edited, or the option turned on
 * while the campaign ran) is still to be returned by its holder. Both days are written as the day entered at the
 * server's midnight (`parseLocalDate`), so they are compared as such.
 */
function returnedByItsCampaign(row: { lateDate: Date; campaign: { endCloseCampaign: boolean; endDate: Date } | null }) {
  return (
    row.campaign?.endCloseCampaign === true && formatLocalDate(row.lateDate) > formatLocalDate(row.campaign.endDate)
  )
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

/**
 * The territories each holder was reminded of already for each due day, whatever became of the notice since:
 * `account:day` → territory ids.
 */
async function remindedOf(
  db: TransactionClient,
  congregationId: number,
  days: string[],
): Promise<Map<string, Set<number>>> {
  const rows = await db.notificationEvent.findMany({
    where: {
      congregationId,
      type: TERRITORY_REMINDER_TYPE,
      entityType: REMINDER_ENTITY,
      entityId: { in: [...new Set(days)].map(dayNumber) },
    },
    select: { recipientId: true, payload: true },
  })
  const reminded = new Map<string, Set<number>>()
  for (const row of rows) {
    const payload = TERRITORY_REMINDER_PAYLOAD.safeParse(JSON.parse(String(row.payload)))
    if (row.recipientId == null || !payload.success) continue
    const key = `${row.recipientId}:${payload.data.dueDay}`
    const ids = reminded.get(key) ?? new Set<number>()
    for (const territory of payload.data.territories) ids.add(territory.territoryId)
    reminded.set(key, ids)
  }
  return reminded
}
