import { Queue } from 'bullmq'
import type { Locale } from '~/i18n/paraglide/runtime'
import { QUEUE_NAMES } from '~/shared/infra/queues.server'
import { getBullMQConnection } from '~/shared/infra/redis.server'
import type { ImportSummary } from './data-transfer.type'

// How long a finished check stays readable: the page reloads it, and an expired one asks for the file again.
// Its own queue, so this retention never trims the export history or another transfer's results.
export const CHECK_RESULT_SECONDS = 60 * 60

export interface DataCheckJobData {
  congregationId: number
  userId: number
  storageKey: string
  /** The uploader's language: the check's warnings are written in it, whichever worker runs the check. */
  locale: Locale
}

export const dataCheckQueue = new Queue<DataCheckJobData, ImportSummary>(QUEUE_NAMES.dataCheck, {
  connection: getBullMQConnection(),
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: { age: CHECK_RESULT_SECONDS },
    removeOnFail: { age: CHECK_RESULT_SECONDS },
  },
})
