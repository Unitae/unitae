import type { Job } from 'bullmq'
import { createLogger } from '~/shared/infra/logger.server'
import type { ImportSummary } from '../server/data-transfer.type'
import type { DataTransferJobData } from '../server/data-transfer-queue.server'
import { runExport } from '../server/export-congregation.server'
import { runImport } from '../server/import-congregation.server'
import { validateImport } from '../server/validate-congregation-import.server'

const logger = createLogger('data-transfer-worker')

// biome-ignore lint/suspicious/noConfusingVoidType: return type reflects that import returns void and export returns string
export function handleDataTransferWork(job: Job<DataTransferJobData>): Promise<string | ImportSummary | void> {
  logger.info(`Starting data transfer job ${job.id}`, { type: job.data.type, congregationId: job.data.congregationId })

  switch (job.data.type) {
    case 'export':
      return runExport(job as Job<Extract<DataTransferJobData, { type: 'export' }>>)
    case 'import':
      return runImport(job as Job<Extract<DataTransferJobData, { type: 'import' }>>)
    case 'validate':
      return validateImport(job.data.storageKey, job.data.congregationId)
  }
}
