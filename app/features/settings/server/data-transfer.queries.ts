import type { Job } from 'bullmq'
import { EXPORT_ARCHIVE_KEPT_MS } from '~/shared/constants/limits'
import { createLogger } from '~/shared/infra/logger.server'
import { type DataCheckJobData, dataCheckQueue } from './data-check-queue.server'
import type { ImportSummary } from './data-transfer.type'
import { type DataTransferJobData, dataTransferQueue } from './data-transfer-queue.server'

const logger = createLogger('data-transfer')

// Every transfer and check job is named by a UUID the server minted. Anything else (a query value a client typed) is
// not a job, and is never handed to Redis: a key of another kind would fail there, and reads as absent here.
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function isJobId(value: string): boolean {
  return JOB_ID.test(value)
}

/**
 * Fetches a data-transfer job by id, but only when it belongs to the given
 * congregation and matches the expected transfer type.
 *
 * `dataTransferQueue` is a single global queue shared by every congregation, so
 * `getJob(id)` returns any tenant's job regardless of the caller. Job ids are
 * random UUIDs at enqueue time (see the export/import actions), which makes a
 * cross-tenant id hard to guess — but the id is never the authorization
 * boundary; this ownership + type check is. A cross-tenant or wrong-type id
 * resolves to `null`, letting routes redirect exactly as they already do for a
 * missing job. A cross-tenant hit is logged as a probe first, so support can
 * spot enumeration attempts.
 */
export async function getOwnedDataTransferJob(
  jobId: string,
  congregationId: number,
  actorId: number,
  type: DataTransferJobData['type'],
): Promise<Job<DataTransferJobData> | null> {
  if (!isJobId(jobId)) return null
  const job = await dataTransferQueue.getJob(jobId)
  const data = job?.data as DataTransferJobData | undefined
  if (!job || !data) {
    return null
  }

  if (data.congregationId !== congregationId) {
    // The job exists but belongs to another congregation — an authenticated
    // admin supplied a foreign job id. Distinct from the benign not-found and
    // wrong-type cases below, this is a cross-tenant probe worth recording
    // (mirrors the manager-path logging in events-auth.server.ts).
    logger.warn('getOwnedDataTransferJob: cross-tenant job access attempt', {
      jobId,
      actorId,
      requestedByCongregation: congregationId,
      ownerCongregation: data.congregationId,
    })
    return null
  }

  if (data.type !== type) {
    return null
  }

  return job as Job<DataTransferJobData>
}

/** The congregation's exports whose archive is still kept, the newest first. */
export async function listKeptExports(
  congregationId: number,
  now: number = Date.now(),
): Promise<{ id: string; finishedOn: number }[]> {
  const jobs = await dataTransferQueue.getJobs(['completed'])
  return jobs
    .filter(job => job.data.type === 'export' && job.data.congregationId === congregationId)
    .map(job => ({ id: String(job.id), finishedOn: job.finishedOn ?? 0 }))
    .filter(archive => archive.finishedOn > now - EXPORT_ARCHIVE_KEPT_MS)
    .sort((a, b) => b.finishedOn - a.finishedOn)
}

/**
 * Fetches an archive check by id, but only when the caller is the one who uploaded it, in the same congregation.
 * A check that is not theirs, or not there, resolves to `null`. The result is typed as it may be read while the
 * check still runs: a completed job's result is null until the worker has written it.
 */
export async function getOwnedDataCheckJob(
  jobId: string,
  congregationId: number,
  userId: number,
): Promise<Job<DataCheckJobData, ImportSummary | null> | null> {
  if (!isJobId(jobId)) return null
  const job = await dataCheckQueue.getJob(jobId)
  const data = job?.data
  if (!job || !data) {
    return null
  }

  if (data.congregationId !== congregationId) {
    logger.warn('getOwnedDataCheckJob: cross-tenant check access attempt', {
      jobId,
      actorId: userId,
      requestedByCongregation: congregationId,
      ownerCongregation: data.congregationId,
    })
    return null
  }

  if (data.userId !== userId) {
    return null
  }

  return job as Job<DataCheckJobData, ImportSummary | null>
}
