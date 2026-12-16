import type { Job } from 'bullmq'
import { remindTomorrowsAssignments } from '~/features/events/server/assignment-reminders.server'
import type { RemindersJobData } from '~/features/events/server/reminders-queue.server'
import { unscopedDb, withScope } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { runInWorkerContext } from '~/shared/utils/worker-locale.server'

const logger = createLogger('reminders-worker')

/**
 * Each hour: every active congregation whose evening it is (from 18:00 in its own zone) reminds its people of
 * tomorrow's assignments. Each one is reminded once an evening, so a run that comes again changes nothing.
 * Per-congregation errors are logged and the sweep goes on; the job then fails, to show where failed jobs are watched.
 */
export async function handleRemindersWork(job: Job<RemindersJobData>): Promise<void> {
  const now = new Date()
  const congregations = await unscopedDb.congregation.findMany({
    where: { active: true, suspendedAt: null },
    select: { id: true, slug: true, timezone: true, locale: true },
  })

  let reminded = 0
  let failed = 0
  for (const cong of congregations) {
    try {
      reminded += await runInWorkerContext(cong.locale, cong.timezone, () =>
        withScope(cong.id, db =>
          remindTomorrowsAssignments(db, { congregationId: cong.id, timeZone: cong.timezone, now }),
        ),
      )
    } catch (error) {
      failed++
      logger.error('Reminders failed for congregation', {
        congregationId: cong.id,
        slug: cong.slug,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  if (reminded > 0 || failed > 0) {
    logger.info('Reminders sweep done', { jobId: job.id, congregations: congregations.length, reminded, failed })
  }
  if (failed > 0) throw new Error(`Reminders failed for ${failed} of ${congregations.length} congregations`)
}
