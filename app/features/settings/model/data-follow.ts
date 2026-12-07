// What the import and export page follows, as the page and its progress route both see it. Pure functions, shared
// by the server (the route's answer) and the browser (the page's poll), so both agree on when the page is stale.

export interface FollowedJobView {
  id: string
  state: string
  progress: number
}

/** The jobs the page follows, by their state. `check` is an archive's check, while it is being read. */
export interface DataFollowView {
  exportJob: FollowedJobView | null
  importJob: FollowedJobView | null
  check: { state: string } | null
}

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

/** A job as the page shows it, with the progress the latest poll read for that same job. */
export function withLiveProgress<T extends FollowedJobView>(
  job: T | null,
  live: FollowedJobView | null | undefined,
): T | null {
  if (!job || !live || live.id !== job.id) return job
  return { ...job, progress: live.progress }
}
