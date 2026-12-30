import type { Job } from 'bullmq'
import { isLocale } from '~/i18n/paraglide/runtime'
import { deleteFileFromStorage } from '~/shared/infra/file-storage.server'
import { createLogger } from '~/shared/infra/logger.server'
import { DEFAULT_LOCALE } from '~/shared/utils/language'
import { runWithLocale } from '~/shared/utils/locale-scope.server'
import type { DataTransferJobData } from '../server/data-transfer-queue.server'
import { runExport } from '../server/export-congregation.server'
import { runImport } from '../server/import-congregation.server'

const logger = createLogger('data-transfer-worker')

// biome-ignore lint/suspicious/noConfusingVoidType: return type reflects that import returns void and export returns string
export function handleDataTransferWork(job: Job<DataTransferJobData>): Promise<string | void> {
  logger.info(`Starting data transfer job ${job.id}`, { type: job.data.type, congregationId: job.data.congregationId })

  switch (job.data.type) {
    case 'export':
      return runExport(job as Job<Extract<DataTransferJobData, { type: 'export' }>>)
    case 'import':
      return importThenDelete(job as Job<Extract<DataTransferJobData, { type: 'import' }>>)
  }
}

/** The uploaded archive has served once imported. A failed import keeps it, to be started again from the page. */
async function importThenDelete(job: Job<Extract<DataTransferJobData, { type: 'import' }>>): Promise<void> {
  // In the language of the check: the names it compared are the ones this compares.
  const locale = isLocale(job.data.locale) ? job.data.locale : DEFAULT_LOCALE
  await runWithLocale(locale, () => runImport(job))
  await deleteFileFromStorage(job.data.storageKey)
}
