import type { Job } from 'bullmq'
import { remindTomorrowsAssignments } from '~/features/events/server/assignment-reminders.server'
import type { RemindersJobData } from '~/features/events/server/reminders-queue.server'
import { type TransactionClient, unscopedDb, withScope } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { runInWorkerContext } from '~/shared/utils/worker-locale.server'

const logger = createLogger('reminders-worker')

// A large congregation's evening, a few queries per person: more than a transaction's usual five seconds may hold.
const SWEEP_TRANSACTION = { timeout: 60_000 }

/** What a sweep is told: the congregation, its zone, and the hour it runs at. */
export interface Reminding {
  congregationId: number
  timeZone: string
  now: Date
}

/** One kind of reminders, run for each congregation in a transaction of its own: one that fails never undoes another. */
export interface ReminderSweep {
  name: string
  run: (db: TransactionClient, ctx: Reminding) => Promise<{ sent: number; failed: number }>
}

/** Tomorrow's assignments and group duties, from 18:00. Other features' sweeps are added where the worker is made. */
export const ASSIGNMENT_SWEEP: ReminderSweep = { name: 'assignments', run: remindTomorrowsAssignments }

/**
 * Each hour: every active congregation whose evening it is (from 18:00 in its own zone) reminds its people of
 * tomorrow's assignments, and its group leaders of their groups' duties; whose morning it is (from 09:00), the holders
 * of territories due back a week later. Each one is reminded once of each kind, so a run that comes again changes
 * nothing. `reminded` counts reminders, not people. A sweep that fails for a congregation, and reminders that could not
 * be written, are logged and the sweep goes on; the job then fails, so the failure shows where failed jobs are
 * monitored.
 */
export async function handleRemindersWork(
  job: Job<RemindersJobData>,
  sweeps: readonly ReminderSweep[] = [ASSIGNMENT_SWEEP],
): Promise<void> {
  const now = new Date()
  const congregations = await unscopedDb.congregation.findMany({
    where: { active: true, suspendedAt: null },
    select: { id: true, slug: true, timezone: true, locale: true },
  })

  let reminded = 0
  let failed = 0
  let notWritten = 0
  for (const cong of congregations) {
    const ctx = { congregationId: cong.id, timeZone: cong.timezone, now }
    for (const sweep of sweeps) {
      try {
        const run = await runInWorkerContext(cong.locale, cong.timezone, () =>
          withScope(cong.id, db => sweep.run(db, ctx), SWEEP_TRANSACTION),
        )
        reminded += run.sent
        notWritten += run.failed
      } catch (error) {
        failed++
        logger.error('Reminders failed for congregation', {
          sweep: sweep.name,
          congregationId: cong.id,
          slug: cong.slug,
          error,
          cause: error instanceof Error ? error.cause : undefined,
        })
      }
    }
  }

  if (reminded > 0 || failed > 0 || notWritten > 0) {
    logger.info('Reminders sweep done', {
      jobId: job.id,
      congregations: congregations.length,
      reminded,
      failed,
      notWritten,
    })
  }
  if (failed > 0) throw new Error(`Reminders failed ${failed} times over ${congregations.length} congregations`)
  if (notWritten > 0) throw new Error(`${notWritten} reminders could not be written`)
}
