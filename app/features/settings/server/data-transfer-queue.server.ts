import { Queue } from 'bullmq'
import { EXPORT_ARCHIVE_KEPT_MS, MS_PER_DAY } from '~/shared/constants/limits'
import { QUEUE_NAMES } from '~/shared/infra/queues.server'
import { getBullMQConnection } from '~/shared/infra/redis.server'
import type { ExportOptions } from './data-transfer.type'

// A finished transfer is remembered as long as an export's archive is kept: "Previous exports" reads it from here.
export const TRANSFER_KEPT = { age: (EXPORT_ARCHIVE_KEPT_MS + MS_PER_DAY) / 1000 }

export const dataTransferQueue = new Queue(QUEUE_NAMES.dataTransfer, {
  connection: getBullMQConnection(),
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: TRANSFER_KEPT,
    removeOnFail: 10,
  },
})

export type DataTransferJobData =
  | {
      type: 'export'
      congregationId: number
      userId: number
      options: ExportOptions
    }
  | {
      type: 'import'
      congregationId: number
      userId: number
      storageKey: string
      /** The language of whoever imports: types are matched by the name they read. */
      locale?: string
    }
