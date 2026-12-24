import type { Job } from 'bullmq'
import type { EmailJobData } from '~/shared/infra/email-queue.server'

export function handleEmailWork(job: Job<EmailJobData>): Promise<void> {
  if (job.data.type === 'notification-digest') return handleNotificationDigest(job.data, isFinalAttempt(job))
  return handleNotificationInstant(job.data, job.id)
}

/** BullMQ counts the attempts that failed before this one: this is the last if no retry is left after it. */
function isFinalAttempt(job: Job<EmailJobData>): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
}

async function handleNotificationDigest(
  data: Extract<EmailJobData, { type: 'notification-digest' }>,
  finalAttempt: boolean,
) {
  const { handleDigestEmail } = await import('../server/handle-notification-email.server')
  return handleDigestEmail(data, { finalAttempt })
}

async function handleNotificationInstant(
  data: Extract<EmailJobData, { type: 'notification-instant' }>,
  jobId: string | undefined,
) {
  const { handleInstantEmail } = await import('../server/handle-notification-email.server')
  return handleInstantEmail(data, jobId)
}
