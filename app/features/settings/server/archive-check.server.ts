import { getOwnedDataCheckJob } from './data-transfer.queries'
import type { ImportSummary } from './data-transfer.type'
import { isArchiveRefusal } from './ndjson-archive'

/**
 * Where an upload's check stands, as the page and the confirmation read it:
 * - `ready`: the archive passed, and holds what the summary says;
 * - `checking`: still running, or finished without a result yet (the page asks again);
 * - `refused`: the archive itself is not one Unitae reads (or is over its limits);
 * - `failed`: the check broke for another reason, so the archive may well be fine;
 * - `expired`: no such check for this upload, or not this caller's, or for another archive.
 */
export type ArchiveCheck =
  | { state: 'ready'; checkId: string; summary: ImportSummary }
  | { state: 'checking' }
  | { state: 'refused' }
  | { state: 'failed' }
  | { state: 'expired' }

/** Reads the check of an archive the caller uploaded: it must be theirs, in their congregation, for this storage key. */
export async function readArchiveCheck(
  checkId: string | null,
  owner: { congregationId: number; userId: number },
  storageKey: string,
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
  return { state: 'checking' }
}
