import { type CongregationInfo, resolveCongregation } from '~/shared/domain/congregation.server'
import { unscopedDb } from '~/shared/infra/db.server'
import type { EmailJobData } from '~/shared/infra/email-queue.server'
import { createLogger } from '~/shared/infra/logger.server'
import { runInWorkerContext } from '~/shared/utils/worker-locale.server'
import { deliverNotice, type EventSendResult } from './deliver-notice.server'
import { batchesOf, type DigestEvent, digestSource, dropExpired } from './digest-batches.server'
import { NOTIFICATION_TYPES } from './notification-types.server'
import { namedRecipient, resolveRoleRecipients } from './resolve-recipients.server'

const logger = createLogger('notification-email')

/** An instant notice's delivery before its recipients: its bell row's source, and whether anything leaves at all. */
interface InstantDelivery {
  source: string
  sent: boolean
}

/** The channels a notice takes to one recipient: those that go (not a demo copy) and that they kept on. */
const channels = (sent: boolean, off: { mailOff: boolean; pushOff: boolean }) => ({
  mail: sent && !off.mailOff,
  push: sent && !off.pushOff,
})

// Delivery semantics: a digest's events are pre-marked `sent` by flush-settled; a successful send needs no DB write. A
// failing batch is marked `failed` (kept in ops until cleanup; resend is manual). Until a send has succeeded in the run,
// a failure rethrows so BullMQ retries the job; on the final attempt the batch is marked instead. Once one has, the
// batch is marked and the job goes on, without a retry. A job that does run again mails nobody twice for 24 hours: each
// e-mail has its key (emailKey, deliver-notice.server.ts), except in a digest without event ids. The closing
// updateMany is logged, never thrown.
// A visitor's demo copy holds whatever addresses they typed: it never mails
// anyone. Judged on the copy itself, not on the demo mode's flag, so no setting can turn it into a relay.
function isDemoCopy(congregation: Pick<CongregationInfo, 'demoExpiresAt'>, congregationId: number): boolean {
  if (congregation.demoExpiresAt == null) return false
  logger.info('Notification e-mail and push suppressed: demo copy (kept behind the bell)', { congregationId })
  return true
}

/** `finalAttempt`: whether BullMQ will run the job again if it throws (see handleEmailWork). */
export async function handleDigestEmail(
  data: Extract<EmailJobData, { type: 'notification-digest' }>,
  { finalAttempt = true }: { finalAttempt?: boolean } = {},
): Promise<void> {
  try {
    await deliverDigest(data, finalAttempt)
  } catch (error) {
    // Thrown before any send: on the last attempt, the notices still `sent` are marked failed, not left sent for good.
    if (finalAttempt) await markUnsentFailed(data.notificationEventIds)
    throw error
  }
}

/** Marks the notices still `sent` (not cancelled, not failed) as failed. Best effort: logged, never thrown. */
async function markUnsentFailed(eventIds: number[]): Promise<void> {
  if (eventIds.length === 0) return
  try {
    await unscopedDb.notificationEvent.updateMany({
      where: { id: { in: eventIds }, status: 'sent' },
      data: { status: 'failed', processedAt: new Date() },
    })
  } catch (error) {
    logger.error('Could not mark digest notices failed after the job failed', { eventIds, error })
  }
}

async function deliverDigest(
  data: Extract<EmailJobData, { type: 'notification-digest' }>,
  finalAttempt: boolean,
): Promise<void> {
  const congregation = await resolveCongregation(data.congregationId)
  if (congregation.suspendedAt) {
    // Suspended tenants must not send email. Rows stay in whatever status
    // flush-settled set them to — suspension is an account-level gate, not a
    // delivery failure. If replayability on reinstatement matters, add a
    // dedicated `suppressed` status; not needed today.
    logger.info('Digest suppressed: congregation is suspended', {
      congregationId: data.congregationId,
      suspendedAt: congregation.suspendedAt,
      events: data.events.length,
    })
    return
  }

  const failedEventIds: number[] = []
  // Shared by every batch of this run: whether an e-mail has left (from then on a failure is marked, not retried).
  const run: DigestRun = { finalAttempt, mailed: false }
  // A demo copy's visitor finds their notices behind the bell; nothing is mailed or pushed.
  const sent = !isDemoCopy(congregation, data.congregationId)
  const { live, expiredIds } = dropExpired(data, new Date())
  // Before any send: a throw here retries a job that has sent nothing yet.
  if (expiredIds.length > 0) {
    await unscopedDb.notificationEvent.updateMany({
      where: { id: { in: expiredIds } },
      data: { status: 'cancelled', processedAt: new Date() },
    })
  }

  await runInWorkerContext(congregation.locale, congregation.timezone, async () => {
    for (const batch of batchesOf(live)) {
      const [event] = batch.events
      let result: EventSendResult
      try {
        result = await sendEventsEmail(batch, data.recipientId, congregation, data.congregationId, sent, run)
      } catch (error) {
        // Until an e-mail has left, the job is retried; after, these events are marked `failed` and the job goes on.
        if (!run.mailed && !run.finalAttempt) throw error
        logger.error('Digest event failed — marking failed', {
          notificationType: event.type,
          entityType: event.entityType,
          entityId: event.entityId,
          together: batch.events.length,
          recipientId: data.recipientId,
          congregationId: data.congregationId,
          error,
        })
        result = 'permanent-failure'
      }
      if (result === 'permanent-failure') failedEventIds.push(...batch.ids)
    }
  })

  // flush-settled marked every event `sent` before this job ran. Override
  // the specific subset that couldn't render (or transiently failed) to
  // `failed` (those dropped as expired are `cancelled` above). Successful
  // events keep the `sent` status — no redundant re-mark.
  if (failedEventIds.length > 0) {
    try {
      await unscopedDb.notificationEvent.updateMany({
        where: { id: { in: failedEventIds } },
        data: { status: 'failed', processedAt: new Date() },
      })
    } catch (error) {
      // Logged, never thrown: the e-mails are out, and a retry only for this mark would run the whole digest again.
      logger.error('Could not mark digest notices failed', {
        eventIds: failedEventIds,
        recipientId: data.recipientId,
        congregationId: data.congregationId,
        error,
      })
    }
  }
}

/**
 * The notice is put behind the bell once per `deliveryId`, which notify() gives the job (the same on each retry). A job
 * queued before it carries none: its queue id (`jobId`) stands in.
 */
export async function handleInstantEmail(
  data: Extract<EmailJobData, { type: 'notification-instant' }>,
  jobId?: string,
): Promise<void> {
  const congregation = await resolveCongregation(data.congregationId)
  if (congregation.suspendedAt) {
    // Same account-level gate as handleDigestEmail; no DB row exists to replay on reinstatement.
    logger.info('Instant notification suppressed: congregation is suspended', {
      congregationId: data.congregationId,
      notificationType: data.notificationType,
      suspendedAt: congregation.suspendedAt,
    })
    return
  }

  const sent = !isDemoCopy(congregation, data.congregationId)
  // `sent`: whether anything leaves at all (not a demo copy); each recipient's choices come on top (channels).
  const delivery = { source: `job:${data.deliveryId ?? jobId ?? crypto.randomUUID()}`, sent }
  await runInWorkerContext(congregation.locale, congregation.timezone, async () => {
    if (data.recipientRole) {
      await sendInstantToRole(data, data.recipientRole, congregation, delivery)
    } else if (data.recipientId) {
      await sendInstantToUser(data, data.recipientId, congregation, delivery)
    }
  })
}

// Role fan-out: per-recipient try/catch, so one transient mailer failure does not keep the notice from the recipients
// after it. The failed one is not retried: instant notifications leave no NotificationEvent row, so the per-recipient
// error log is the only trace.
async function sendInstantToRole(
  data: Extract<EmailJobData, { type: 'notification-instant' }>,
  recipientRole: string,
  congregation: CongregationInfo,
  delivery: InstantDelivery,
): Promise<void> {
  const recipients = await resolveRoleRecipients(unscopedDb, data.congregationId, recipientRole, data.notificationType)

  for (const { mailOff, pushOff, ...recipient } of recipients) {
    try {
      await deliverNotice(data.notificationType, [data.payload], recipient, congregation, {
        source: delivery.source,
        ...channels(delivery.sent, { mailOff, pushOff }),
      })
    } catch (error) {
      logger.error('Instant notification failed transiently for recipient', {
        notificationType: data.notificationType,
        userId: recipient.userId,
        congregationId: data.congregationId,
        error,
      })
    }
  }
}

// Single-recipient path: lets transient mailer failures propagate so the BullMQ job-level retry (with backoff)
// re-attempts delivery. The e-mail's key keeps a retry from sending a second copy when the first one did leave.
async function sendInstantToUser(
  data: Extract<EmailJobData, { type: 'notification-instant' }>,
  recipientId: number,
  congregation: CongregationInfo,
  delivery: InstantDelivery,
): Promise<void> {
  const user = await namedRecipient(unscopedDb, data.congregationId, recipientId, data.notificationType)
  if (!user) {
    // Deactivated, deleted, or cross-congregation — no delivery target. Warn
    // (not debug) so an operator can distinguish this from a queue drop when
    // investigating "why didn't user X get their notification".
    logger.warn('Instant notification skipped: recipient not found or inactive', {
      notificationType: data.notificationType,
      recipientId,
      congregationId: data.congregationId,
    })
    return
  }

  // Its preference turns the e-mail off, never the bell.
  const { mailOff, pushOff, ...recipient } = user
  await deliverNotice(data.notificationType, [data.payload], recipient, congregation, {
    source: delivery.source,
    ...channels(delivery.sent, { mailOff, pushOff }),
  })
}

/** One run of a digest job: its attempt, and whether an e-mail has left in it (set as each one does). */
interface DigestRun {
  finalAttempt: boolean
  mailed: boolean
}

async function sendEventsEmail(
  { events, ids }: { events: [DigestEvent, ...DigestEvent[]]; ids: number[] },
  recipientId: number,
  congregation: CongregationInfo,
  congregationId: number,
  sent: boolean,
  run: DigestRun,
): Promise<EventSendResult> {
  const [event] = events
  const source = digestSource(ids, event)
  if (recipientId === 0) return sendToRole(event, source, congregation, congregationId, sent, run)
  const onMailed = () => {
    run.mailed = true
  }

  const user = await namedRecipient(unscopedDb, congregationId, recipientId, event.type)
  if (!user) {
    // Deactivated or deleted since the flush: not a render failure, so no row flip.
    logger.warn('Digest event skipped: recipient not found or inactive', {
      notificationType: event.type,
      recipientId,
      congregationId,
    })
    return 'delivered'
  }

  // Its preference turns the e-mail off, never the bell.
  const { mailOff, pushOff, ...recipient } = user
  return await deliverNotice(
    event.type,
    events.map(each => each.payload),
    recipient,
    congregation,
    { source, ...channels(sent, { mailOff, pushOff }), onMailed },
  )
}

/** A digest's event sent to the role's holders: each one's e-mail is its own, a failure of one does not stop the rest. */
async function sendToRole(
  event: DigestEvent,
  source: string,
  congregation: CongregationInfo,
  congregationId: number,
  sent: boolean,
  run: DigestRun,
): Promise<EventSendResult> {
  const onMailed = () => {
    run.mailed = true
  }
  const config = NOTIFICATION_TYPES[event.type]
  if (!config || !('recipientRole' in config) || !config.recipientRole) {
    // Type is not registered (drift after a rename) or lacks a recipientRole:
    // no way to deliver. Permanent failure so the drift surfaces in the DB.
    logger.error('Digest event references unresolvable role config', { type: event.type })
    return 'permanent-failure'
  }
  const recipients = await resolveRoleRecipients(unscopedDb, congregationId, config.recipientRole, event.type)
  // An empty list is not a failure: nobody is eligible.
  let result: EventSendResult = 'delivered'
  for (const { mailOff, pushOff, ...recipient } of recipients) {
    try {
      const status = await deliverNotice(event.type, [event.payload], recipient, congregation, {
        source,
        ...channels(sent, { mailOff, pushOff }),
        onMailed,
      })
      if (status === 'permanent-failure') result = 'permanent-failure'
    } catch (error) {
      // Until an e-mail has left, rethrow so the job retries. Afterwards the fan-out goes on, and the notice is marked failed.
      if (!run.mailed && !run.finalAttempt) throw error
      logger.error('Digest role-fanout: mailer failed for recipient', {
        notificationType: event.type,
        userId: recipient.userId,
        congregationId,
        error,
      })
      result = 'permanent-failure'
    }
  }
  return result
}
