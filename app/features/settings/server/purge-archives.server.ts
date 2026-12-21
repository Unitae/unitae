import { EXPORT_ARCHIVE_KEPT_MS, IMPORT_ARCHIVE_KEPT_MS } from '~/shared/constants/limits'
import { deleteFileFromStorage, listFiles } from '~/shared/infra/file-storage.server'

// Only the names the app gives its archives: an export its job's id, an upload an id of its own.
const ARCHIVE_NAME = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.unitae$/

/**
 * Deletes a congregation's archives once their time is up: each is a full copy of its personal data. Read from the
 * storage, not from the queue, which forgets jobs whose file is still there. Resolves with how many were due; a file
 * the storage refuses to delete is logged there and due again the next night.
 */
export async function purgeExpiredArchives(
  congregationId: number,
  now: Date,
): Promise<{ exports: number; imports: number }> {
  return {
    exports: await purge(congregationId, 'exports', now.getTime() - EXPORT_ARCHIVE_KEPT_MS),
    imports: await purge(congregationId, 'imports', now.getTime() - IMPORT_ARCHIVE_KEPT_MS),
  }
}

async function purge(congregationId: number, folder: 'exports' | 'imports', before: number): Promise<number> {
  const files = await listFiles(congregationId, folder)
  const expired = files.filter(file => ARCHIVE_NAME.test(file.key) && file.modifiedAt.getTime() < before)
  for (const file of expired) await deleteFileFromStorage(file.key)
  return expired.length
}
