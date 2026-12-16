import type { Job } from 'bullmq'
import { remindTomorrowsAssignments } from '~/features/events/server/assignment-reminders.server'
import type { RemindersJobData } from '~/features/events/server/reminders-queue.server'
import { unscopedDb, withScope } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { runInWorkerContext } from '~/shared/utils/worker-locale.server'

const logger = createLogger('reminders-worker')

// A large congregation's evening, a few queries per person: more than a transaction's usual five seconds may hold.
const SWEEP_TRANSACTION = { timeout: 60_000 }

/**
 * Each hour: every active congregation whose evening it is (from 18:00 in its own zone) reminds its people of
 * tomorrow's assignments, and its group leaders of their groups' duties. Each one is reminded once an evening of each
 * kind, so a run that comes again changes nothing. `reminded` counts reminders, not people.
 * Per-congregation errors, and reminders that could not be written, are logged and the sweep goes on; the job then
 * fails, so the failure shows where failed jobs are monitored.
 */
export async function handleRemindersWork(job: Job<RemindersJobData>): Promise<void> {
  const now = new Date()
  const congregations = await unscopedDb.congregation.findMany({
    where: { active: true, suspendedAt: null },
    select: { id: true, slug: true, timezone: true, locale: true },
  })

  let reminded = 0
  let failed = 0
  let notWritten = 0
  for (const cong of congregations) {
    try {
      const run = await runInWorkerContext(cong.locale, cong.timezone, () =>
        withScope(
          cong.id,
          db => remindTomorrowsAssignments(db, { congregationId: cong.id, timeZone: cong.timezone, now }),
          SWEEP_TRANSACTION,
        ),
      )
      reminded += run.sent
      notWritten += run.failed
    } catch (error) {
      failed++
      logger.error('Reminders failed for congregation', {
        congregationId: cong.id,
        slug: cong.slug,
        error,
        cause: error instanceof Error ? error.cause : undefined,
      })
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
  if (failed > 0) throw new Error(`Reminders failed for ${failed} of ${congregations.length} congregations`)
  if (notWritten > 0) throw new Error(`${notWritten} reminders could not be written`)
}
