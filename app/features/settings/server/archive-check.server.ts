import type { JobState } from 'bullmq'
import type { ArchiveCheckState } from '~/features/settings/model/data-follow'
import { createLogger } from '~/shared/infra/logger.server'
import { getOwnedDataCheckJob } from './data-transfer.queries'
import type { ImportSummary } from './data-transfer.type'
import { isArchiveRefusal } from './ndjson-archive'

const logger = createLogger('settings-data')

/**
 * How long a check may wait, from the moment it was queued, before the worker is taken to be down. The help article
 * (congregation-data.md, in each language) states this value: change both together.
 */
export const CHECK_START_LIMIT_MS = 10 * 60 * 1000

/** The states of a check no worker has picked up. BullMQ never reports `paused` from `getState()`. */
const NOT_STARTED_STATES: ReadonlySet<JobState> = new Set<JobState>([
  'waiting',
  'delayed',
  'prioritized',
  'waiting-children',
])

/** Bound of the once-per-check warning memory: past it the memory restarts, so a warning can repeat after a long run. */
const REPORTED_LIMIT = 500

/** Checks already reported as never started, so the warning is logged once per check and process. */
const reportedNotStarted = new Set<string>()

/**
 * Where an upload's check stands, as the page and the confirmation read it:
 * - `ready`: the archive passed, and holds what the summary says;
 * - `checking`: still running, or finished without a result yet (the page asks again);
 * - `not-started`: still waiting past CHECK_START_LIMIT_MS since it was queued, and never picked up by a worker;
 * - `refused`: the archive itself is not one Unitae reads (or is over its limits);
 * - `failed`: the check broke for another reason, so the archive may well be fine;
 * - `expired`: no such check for this upload, not this caller's, for another archive, or gone from the queue.
 */
export type ArchiveCheck =
  | { state: 'ready'; checkId: string; summary: ImportSummary }
  | { state: Exclude<ArchiveCheckState, 'ready'> }

/**
 * Reads the check of an archive the caller uploaded: it must be theirs, in their congregation, for this storage key.
 * `now` is the moment the wait is measured at (the present by default); a check that is no longer in the queue reads
 * as expired.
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
  if (state === 'unknown') return { state: 'expired' }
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
  // A check that was picked up once (a stalled job sent back to waiting) has started: only a check never picked up counts.
  const waitedMs = now - job.timestamp
  if (NOT_STARTED_STATES.has(state) && job.processedOn == null && waitedMs > CHECK_START_LIMIT_MS) {
    const id = String(job.id)
    if (!reportedNotStarted.has(id)) {
      if (reportedNotStarted.size >= REPORTED_LIMIT) reportedNotStarted.clear()
      reportedNotStarted.add(id)
      logger.warn('Archive check never started: is a worker running?', {
        checkId: id,
        congregationId: owner.congregationId,
        state,
        waitedMs,
      })
    }
    return { state: 'not-started' }
  }
  return { state: 'checking' }
}
