import { createLogger } from '~/shared/infra/logger.server'
import { getOwnedDataCheckJob } from './data-transfer.queries'
import type { ImportSummary } from './data-transfer.type'
import { isArchiveRefusal } from './ndjson-archive'

const logger = createLogger('settings-data')

/** How long a check may wait, from the moment it was queued, before the worker is taken to be down. */
export const CHECK_START_LIMIT_MS = 10 * 60 * 1000

/** The states of a check the worker has not picked up yet. */
const NOT_STARTED_STATES = new Set(['waiting', 'delayed', 'paused', 'prioritized', 'waiting-children'])

/** Checks already reported as never started, so the warning is logged once per check and process. */
const reportedNotStarted = new Set<string>()

/**
 * Where an upload's check stands, as the page and the confirmation read it:
 * - `ready`: the archive passed, and holds what the summary says;
 * - `checking`: still running, or finished without a result yet (the page asks again);
 * - `not-started`: still waiting ten minutes after it was queued, so no worker is taking checks;
 * - `refused`: the archive itself is not one Unitae reads (or is over its limits);
 * - `failed`: the check broke for another reason, so the archive may well be fine;
 * - `expired`: no such check for this upload, or not this caller's, or for another archive.
 */
export type ArchiveCheck =
  | { state: 'ready'; checkId: string; summary: ImportSummary }
  | { state: 'checking' }
  | { state: 'not-started' }
  | { state: 'refused' }
  | { state: 'failed' }
  | { state: 'expired' }

/**
 * Reads the check of an archive the caller uploaded: it must be theirs, in their congregation, for this storage key.
 * `now` is the moment the wait is measured at (the present by default).
 */
export async function readArchiveCheck(
  checkId: string | null,
  owner: { congregationId: number; userId: number },
  storageKey: string,
  now: number = Date.now(),
): Promise<ArchiveCheck> {
  const job = checkId ? await getOwnedDataCheckJob(checkId, owner.congregationId, owner.userId) : null
  if (!job || job.data.storageKey !== storageKey) return { state: 'expired' }

  const state = await job.getState()
  if (state === 'completed') {
    // The job is read before its state: a snapshot taken just before the worker wrote the result has no result yet.
    return job.returnvalue
      ? { state: 'ready', checkId: String(job.id), summary: job.returnvalue }
      : { state: 'checking' }
  }
  if (state === 'failed') {
    // The reason is read from the same snapshot: none yet means the failure is newer than it, so ask again.
    if (job.failedReason == null) return { state: 'checking' }
    return isArchiveRefusal(job.failedReason) ? { state: 'refused' } : { state: 'failed' }
  }
  if (NOT_STARTED_STATES.has(state) && now - job.timestamp > CHECK_START_LIMIT_MS) {
    const id = String(job.id)
    if (!reportedNotStarted.has(id)) {
      reportedNotStarted.add(id)
      logger.warn(`Archive check ${id} has not started ten minutes after it was queued: is a worker running?`)
    }
    return { state: 'not-started' }
  }
  return { state: 'checking' }
}
