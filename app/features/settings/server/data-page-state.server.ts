import type { DataFollowView } from '~/features/settings/model/data-follow'
import { Permission } from '~/shared/types/permission'
import { type ArchiveCheck, readArchiveCheck } from './archive-check.server'
import { getOwnedDataTransferJob } from './data-transfer.queries'
import { importStorageKey } from './import-storage-key.server'

/** What the import and export page lets its caller do. */
export interface DataPageRights {
  canExport: boolean
  canImport: boolean
}

/** An export or an import the page follows: its state, progress, and why it failed. */
export interface FollowedJob {
  id: string
  state: string
  progress: number
  failedReason: string | null
}

/**
 * The jobs the page follows, read for the caller: an archive's check, the export and the import under way. The
 * congregation's transfers are shared by its administrators: a job is the caller's when it is in their congregation
 * and of the right kind, not only when they started it. Another account's archive check reads as expired.
 */
export interface FollowedDataState {
  exportJob: FollowedJob | null
  importJob: FollowedJob | null
  /** The archive the page is checking, when the URL names one. */
  archive: string | null
  check: ArchiveCheck | null
}

/** An import restores roles, permissions, accounts and assignments, so it can grant anything: admin only. */
export function dataRightsOf(permissions: Set<Permission>): DataPageRights {
  const canImport = permissions.has(Permission.CanImportCongregationData) && permissions.has(Permission.CanDoAnything)
  return { canExport: permissions.has(Permission.CanExportCongregationData), canImport }
}

/** The poll's answer: the jobs the page follows, with only what the page keeps current (no failure reasons). */
export function toFollowView(followed: FollowedDataState): DataFollowView {
  const view = (job: FollowedJob | null) => (job ? { id: job.id, state: job.state, progress: job.progress } : null)
  return {
    exportJob: view(followed.exportJob),
    importJob: view(followed.importJob),
    check: followed.check ? { state: followed.check.state } : null,
  }
}

async function followedJob(
  jobId: string | null,
  congregationId: number,
  actorId: number,
  type: 'export' | 'import',
): Promise<FollowedJob | null> {
  if (!jobId) return null
  const job = await getOwnedDataTransferJob(jobId, congregationId, actorId, type)
  if (!job) return null
  return {
    id: jobId,
    state: await job.getState(),
    progress: typeof job.progress === 'number' ? job.progress : 0,
    failedReason: job.failedReason ?? null,
  }
}

/**
 * Reads the state of the jobs the page follows, from the page's URL: only the ones the caller's rights allow, and
 * each only when it is theirs (a job of another account or congregation reads as absent). The page and its progress
 * route both read through here, so they agree on what is followed.
 */
export async function readFollowedDataState(
  params: URLSearchParams,
  actor: { congregationId: number; userId: number },
  rights: DataPageRights,
  now: number = Date.now(),
): Promise<FollowedDataState> {
  const archive = rights.canImport ? params.get('import') : null
  const storageKey = archive ? importStorageKey(actor.congregationId, archive) : null
  const check =
    archive && storageKey
      ? await readArchiveCheck(params.get('check'), actor, storageKey, now)
      : archive
        ? { state: 'expired' as const }
        : null
  return {
    exportJob: rights.canExport
      ? await followedJob(params.get('export'), actor.congregationId, actor.userId, 'export')
      : null,
    importJob: rights.canImport
      ? await followedJob(params.get('importJob'), actor.congregationId, actor.userId, 'import')
      : null,
    archive,
    check,
  }
}
