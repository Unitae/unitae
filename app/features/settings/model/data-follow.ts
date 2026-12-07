// What the import and export page follows, as the page and its progress route both see it. Pure functions and types,
// client-safe: the server projects its answer to this shape (toFollowView, in data-page-state.server.ts) and the
// browser reads it, so both agree on when the page is stale.

/** Where an archive's check stands. `ready` carries its summary on the server only, never in the poll. */
export type ArchiveCheckState = 'ready' | 'checking' | 'not-started' | 'refused' | 'failed' | 'expired'

export interface FollowedJobView {
  id: string
  state: string
  progress: number
}

/** The jobs the page follows, by their state. `check` is an archive's check, while it is being read. */
export interface DataFollowView {
  exportJob: FollowedJobView | null
  importJob: FollowedJobView | null
  check: { state: ArchiveCheckState } | null
}

/** The progress route's answer: the jobs, or `unavailable` when they could not be read this time. */
export type FollowAnswer = DataFollowView | { unavailable: true }

const FINAL_JOB_STATES = new Set(['completed', 'failed'])

/** The states the page shows: the page is stale, and reloads, only when this key changes. */
export function followKey(view: DataFollowView): string {
  return JSON.stringify([view.exportJob?.state ?? null, view.importJob?.state ?? null, view.check?.state ?? null])
}

/** Whether the page still waits on something: a job not yet ended, or an archive still being checked. */
export function isFollowing(view: DataFollowView): boolean {
  const running = (job: FollowedJobView | null) => job !== null && !FINAL_JOB_STATES.has(job.state)
  return running(view.exportJob) || running(view.importJob) || view.check?.state === 'checking'
}

/** Whether an answer is the jobs themselves, rather than a poll that could not read them. */
export function isFollowAnswer(answer: FollowAnswer): answer is DataFollowView {
  return !('unavailable' in answer)
}

/** A job as the page shows it, with the progress the latest poll read for that same job. */
export function withLiveProgress<T extends FollowedJobView>(
  job: T | null,
  live: FollowedJobView | null | undefined,
): T | null {
  if (!job || !live || live.id !== job.id) return job
  return { ...job, progress: live.progress }
}
