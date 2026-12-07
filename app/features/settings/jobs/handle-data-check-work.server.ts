import type { Job } from 'bullmq'
import { isLocale } from '~/i18n/paraglide/runtime'
import { createLogger } from '~/shared/infra/logger.server'
import { DEFAULT_LOCALE } from '~/shared/utils/language'
import { runWithLocale } from '~/shared/utils/locale-scope.server'
import type { DataCheckJobData } from '../server/data-check-queue.server'
import type { ImportSummary } from '../server/data-transfer.type'
import { validateImport } from '../server/validate-congregation-import.server'

const logger = createLogger('data-check-worker')

/** Checks an uploaded archive and reports what it holds, in the uploader's language. */
export function handleDataCheckWork(job: Job<DataCheckJobData, ImportSummary>): Promise<ImportSummary> {
  logger.info(`Starting archive check ${job.id}`, { congregationId: job.data.congregationId })
  const locale = isLocale(job.data.locale) ? job.data.locale : DEFAULT_LOCALE
  return runWithLocale(locale, () => validateImport(job.data.storageKey, job.data.congregationId))
}
