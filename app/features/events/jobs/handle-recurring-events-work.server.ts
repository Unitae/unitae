import type { Job } from 'bullmq'
import { tellPublishedByJob } from '~/features/events/server/publication-notices.server'
import type { PublishedSchedule } from '~/features/events/server/published-assignments.queries'
import { extendRecurringEvents } from '~/features/events/server/recurring-events.server'
import type { RecurringEventsJobData } from '~/features/events/server/recurring-events-queue.server'
import { unscopedDb, withScope } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { runInWorkerContext } from '~/shared/utils/worker-locale.server'

const logger = createLogger('recurring-events-worker')

// Two months of events and their people's notices in one go: more than a transaction's usual five seconds may hold.
const SWEEP_TRANSACTION = { timeout: 60_000 }

/**
 * Iterates every active congregation and keeps its recurring templates' events created two months ahead, in the
 * congregation's own time zone. Per-congregation errors are logged and swallowed — one tenant's failure never stops
 * the sweep; the next run converges.
 */
export async function handleRecurringEventsWork(job: Job<RecurringEventsJobData>): Promise<void> {
  const now = new Date()
  logger.info('Recurring events sweep starting', { triggeredAt: job.data.triggeredAt, jobId: job.id })

  const congregations = await unscopedDb.congregation.findMany({
    where: { active: true, suspendedAt: null },
    select: { id: true, slug: true, timezone: true, locale: true },
  })

  let created = 0
  let failed = 0
  for (const cong of congregations) {
    try {
      // In the congregation's language: what the job writes for it (a main room's « Salle principale ») is in it.
      created += await runInWorkerContext(cong.locale, cong.timezone, async () => {
        const published: PublishedSchedule[] = []
        return withScope(
          cong.id,
          async db => {
            const made = await extendRecurringEvents(db, {
              congregationId: cong.id,
              timeZone: cong.timezone,
              now,
              onPublished: schedules => published.push(...schedules),
            })
            // In the same transaction: what is published is told, or neither is.
            await tellPublishedByJob(db, published, { congregationId: cong.id, timeZone: cong.timezone })
            return made
          },
          SWEEP_TRANSACTION,
        )
      })
    } catch (error) {
      failed++
      logger.error('Recurring events sweep failed for congregation', {
        congregationId: cong.id,
        slug: cong.slug,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  logger.info('Recurring events sweep done', { congregations: congregations.length, created, failed })
  // A failed job, not a completed one with a number in a log line: so it shows where failed jobs are watched.
  if (failed > 0)
    throw new Error(`Recurring events sweep failed for ${failed} of ${congregations.length} congregations`)
}
