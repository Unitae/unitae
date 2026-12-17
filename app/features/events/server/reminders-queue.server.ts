import { Queue } from 'bullmq'
import { QUEUE_NAMES } from '~/shared/infra/queues.server'
import { getBullMQConnection } from '~/shared/infra/redis.server'

export const remindersQueue = new Queue(QUEUE_NAMES.reminders, {
  connection: getBullMQConnection(),
  defaultJobOptions: {
    // Hourly and idempotent: a missed or failed run converges on the next hour, unless it was the last of its window
    // (the evening's for assignments, the day's for territories): those reminders are then lost.
    attempts: 1,
    removeOnComplete: { count: 30 },
    removeOnFail: { count: 30 },
  },
})

export interface RemindersJobData {
  triggeredAt: string
}
