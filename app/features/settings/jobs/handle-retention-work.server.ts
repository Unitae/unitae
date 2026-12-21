import type { Job } from 'bullmq'
import { autoAnonymizeRetentionCandidates, causeOf } from '~/features/settings/server/anonymize-retention.server'
import { eraseLeftAccounts } from '~/features/settings/server/erase-left-accounts.server'
import { purgeExpiredArchives } from '~/features/settings/server/purge-archives.server'
import type { RetentionJobData } from '~/features/settings/server/retention-queue.server'
import { DEFAULT_RETENTION_MONTHS } from '~/shared/constants/limits'
import { unscopedDb, withScope } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'

const logger = createLogger('retention-worker')

/**
 * Iterates every active congregation and runs the auto-anonymize pass
 * for members past the retention window, then erases the accounts of
 * anonymised records. Errors on a per-congregation
 * basis are logged and swallowed — one tenant's failure does not stop
 * the sweep.
 *
 * Then deletes every congregation's expired archives.
 */
export async function handleRetentionWork(job: Job<RetentionJobData>): Promise<void> {
  const now = new Date()
  logger.info('Retention sweep starting', { triggeredAt: job.data.triggeredAt, jobId: job.id })

  const congregations = await unscopedDb.congregation.findMany({
    where: { active: true, suspendedAt: null },
    select: { id: true, slug: true },
  })

  let totalAnonymized = 0
  let totalSkipped = 0
  let totalAccountsErased = 0
  let totalAccountsSkipped = 0
  let failedCongregations = 0

  for (const cong of congregations) {
    try {
      // A congregation's first sweep may hold hundreds of leavers: past the 5 s default, its transaction would be lost
      // every night.
      const result = await withScope(
        cong.id,
        db => autoAnonymizeRetentionCandidates(db, cong.id, DEFAULT_RETENTION_MONTHS, now, 0),
        { timeout: 60_000 },
      )
      totalAnonymized += result.anonymized
      totalSkipped += result.skipped
      if (result.anonymized > 0 || result.skipped > 0) {
        logger.info('Retention sweep completed for congregation', {
          congregationId: cong.id,
          slug: cong.slug,
          anonymized: result.anonymized,
          skipped: result.skipped,
        })
      }
      // In a transaction of its own: a failure here does not undo the records already anonymised.
      const accounts = await withScope(cong.id, db => eraseLeftAccounts(db, cong.id, 0), { timeout: 60_000 })
      totalAccountsErased += accounts.erased
      totalAccountsSkipped += accounts.skipped
      if (accounts.erased > 0 || accounts.skipped > 0 || accounts.cleaned > 0) {
        logger.info('Accounts of anonymised records erased', { congregationId: cong.id, slug: cong.slug, ...accounts })
      }
    } catch (error) {
      failedCongregations++
      logger.error('Retention sweep failed for congregation', {
        congregationId: cong.id,
        slug: cong.slug,
        error: error instanceof Error ? error.message : String(error),
        // Why the transaction was lost (a timeout, a dropped connection), not only that it was.
        ...(error instanceof Error && error.cause != null && { cause: causeOf(error) }),
      })
    }
  }

  logger.info('Retention sweep done', {
    congregations: congregations.length,
    totalAnonymized,
    totalSkipped,
    totalAccountsErased,
    totalAccountsSkipped,
    failedCongregations,
  })

  await purgeArchives(now)
}

/** Every congregation's, a suspended or inactive one's too: its archives are personal data all the same. */
async function purgeArchives(now: Date): Promise<void> {
  const congregations = await unscopedDb.congregation.findMany({ select: { id: true } })
  for (const { id } of congregations) {
    try {
      const deleted = await purgeExpiredArchives(id, now)
      if (deleted.exports > 0 || deleted.imports > 0) {
        logger.info('Expired archives deleted', { congregationId: id, ...deleted })
      }
    } catch (error) {
      logger.error('Expired archives not deleted', { congregationId: id, error })
    }
  }
}
