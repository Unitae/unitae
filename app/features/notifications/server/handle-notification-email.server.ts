import { notificationRecipientFilter } from '~/shared/auth/permissions.server'
import { type CongregationInfo, resolveCongregation } from '~/shared/domain/congregation.server'
import { unscopedDb } from '~/shared/infra/db.server'
import type { EmailJobData } from '~/shared/infra/email-queue.server'
import { createLogger } from '~/shared/infra/logger.server'
import { sendEmail } from '~/shared/infra/mailer.server'
import { displayFirstname } from '~/shared/utils/display-name'
import { accountLocale, runWithLocale } from '~/shared/utils/locale-scope.server'
import { runInWorkerContext } from '~/shared/utils/worker-locale.server'
import { batchesOf, type DigestEvent } from './digest-batches.server'
import { recordInbox } from './inbox.server'
import { NOTIFICATION_TYPES } from './notification-types.server'
import { renderBatchEmail, renderNotificationEmail } from './render-notification-email.server'
import {
  isNotificationDisabledForUser,
  type ResolvedRecipient,
  resolveRoleRecipients,
} from './resolve-recipients.server'

/**
 * How a notice reaches one recipient: always behind their bell, once per `source`; by e-mail unless `mail` is false
 * (they turned its e-mail off, or the congregation is a visitor's demo copy).
 */
interface Delivery {
  source: string
  mail: boolean
}

const logger = createLogger('notification-email')

// Return value of the per-event send loop.
// - `delivered`: sendEmail returned successfully, OR the send was a
//   deliberate no-op (recipient not found, preference disabled). The DB row
//   keeps its current status.
// - `permanent-failure`: the render layer refused to emit (unregistered type
//   or Zod-invalid payload). The digest tracks these ids and flips their DB
//   row to `status: 'failed'`. Callers ALSO coerce transient mailer failures
//   to this value from their catch blocks — semantically they're different
//   (render vs. delivery) but both need the row flipped and are logged with
//   distinct messages, so tracking one shared value keeps the return type
//   narrow. Transient mailer failures propagate out of sendNotificationToUser
//   as thrown errors; each caller decides whether to re-throw (single-
//   recipient path, safe to retry) or catch-and-log (multi-recipient path,
//   avoid re-mailing successes).
type EventSendResult = 'delivered' | 'permanent-failure'

// Delivery semantics: a digest is a batch of events pre-marked `sent` by
// flush-settled. Successful sends require no DB write. Render failures and
// transient mailer failures are caught per-event and flipped to `failed` so
// the row survives inside the 30-day cleanup window and shows up in ops
// queries against `status: 'failed'`. There is no automatic retry for
// `failed` rows — recovery is manual today (see notifications.md follow-up
// on resend tooling). The send LOOP itself never throws; the trailing
// updateMany can throw (DB blip) and would trigger a BullMQ retry, but by
// then all sends have already happened, so this is the one uncovered edge.
// A visitor's demo copy holds whatever addresses they typed: it never mails
// anyone. Judged on the copy itself, not on the demo mode's flag, so no setting can turn it into a relay.
function isDemoCopy(congregation: Pick<CongregationInfo, 'demoExpiresAt'>, congregationId: number): boolean {
  if (congregation.demoExpiresAt == null) return false
  logger.info('Notification suppressed: demo copy', { congregationId })
  return true
}

export async function handleDigestEmail(data: Extract<EmailJobData, { type: 'notification-digest' }>): Promise<void> {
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
  // A demo copy's visitor finds their notices behind the bell; nothing is mailed.
  const mail = !isDemoCopy(congregation, data.congregationId)

  await runInWorkerContext(congregation.locale, congregation.timezone, async () => {
    for (const batch of batchesOf(data)) {
      const [event] = batch.events
      let result: EventSendResult
      try {
        result = await sendEventsEmail(batch, data.recipientId, congregation, data.congregationId, mail)
      } catch (error) {
        // Transient mailer failure. Do NOT re-throw — the retry would re-mail
        // events earlier in this loop that already reached Resend. Mark these
        // specific events `failed` so they stay queryable in ops until cleanup
        // deletes them at 30 days.
        logger.error('Digest event failed transiently — marking failed', {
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
  // `failed`. Successful events keep the `sent` status — no redundant re-mark.
  if (failedEventIds.length > 0) {
    await unscopedDb.notificationEvent.updateMany({
      where: { id: { in: failedEventIds } },
      data: { status: 'failed', processedAt: new Date() },
    })
  }
}

/**
 * `jobId`: the queue's id of the job, the same on each of its retries, so a retried delivery puts the notice behind the
 * bell once. Absent, each attempt writes its own.
 */
export async function handleInstantEmail(
  data: Extract<EmailJobData, { type: 'notification-instant' }>,
  jobId?: string,
): Promise<void> {
  const congregation = await resolveCongregation(data.congregationId)
  if (congregation.suspendedAt) {
    // Same account-level gate as handleDigestEmail. No DB row exists for
    // instant notifications (they bypass NotificationEvent) — nothing to
    // replay on reinstatement, so the digest's `suppressed`-status
    // consideration doesn't apply here.
    logger.info('Instant notification suppressed: congregation is suspended', {
      congregationId: data.congregationId,
      notificationType: data.notificationType,
      suspendedAt: congregation.suspendedAt,
    })
    return
  }

  const delivery = {
    source: `job:${jobId ?? crypto.randomUUID()}`,
    mail: !isDemoCopy(congregation, data.congregationId),
  }
  await runInWorkerContext(congregation.locale, congregation.timezone, async () => {
    if (data.recipientRole) {
      await sendInstantToRole(data, data.recipientRole, congregation, delivery)
    } else if (data.recipientId) {
      await sendInstantToUser(data, data.recipientId, congregation, delivery)
    }
  })
}

// Role fan-out: per-recipient try/catch so one transient mailer failure does
// not abort the fan-out and trigger a BullMQ retry that re-mails the earlier
// (successful) recipients. Instant notifications leave no DB row, so the
// per-recipient error log is the only trace.
async function sendInstantToRole(
  data: Extract<EmailJobData, { type: 'notification-instant' }>,
  recipientRole: string,
  congregation: CongregationInfo,
  delivery: Delivery,
): Promise<void> {
  const recipients = await resolveRoleRecipients(unscopedDb, data.congregationId, recipientRole, data.notificationType)

  for (const { mailOff, ...recipient } of recipients) {
    try {
      await sendNotificationToUser(data.notificationType, [data.payload], recipient, congregation, {
        ...delivery,
        mail: delivery.mail && !mailOff,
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

// Single-recipient path: lets transient mailer failures propagate so the
// BullMQ job-level retry (with backoff) re-attempts delivery. No duplicate
// risk because there is exactly one recipient per job attempt.
async function sendInstantToUser(
  data: Extract<EmailJobData, { type: 'notification-instant' }>,
  recipientId: number,
  congregation: CongregationInfo,
  delivery: Delivery,
): Promise<void> {
  const user = await unscopedDb.userAccount.findFirst({
    where: { id: recipientId, congregationId: data.congregationId, ...notificationRecipientFilter },
    select: { id: true, email: true, firstname: true, locale: true, member: { select: { firstname: true } } },
  })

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

  // The same preference the role branch reads (resolveRoleRecipients): it turns the e-mail off, never the bell.
  const disabled = await isNotificationDisabledForUser(unscopedDb, user.id, data.congregationId, data.notificationType)

  await sendNotificationToUser(
    data.notificationType,
    [data.payload],
    { userId: user.id, email: user.email, firstname: displayFirstname(user), locale: user.locale },
    congregation,
    { ...delivery, mail: delivery.mail && !disabled },
  )
}

/** The events' rows, which flush-settled marks sent once: written again on a retry, the notice stays one. */
function digestSource(ids: number[], event: DigestEvent): string {
  if (ids.length > 0) return `event:${ids.join(',')}`
  return `event:${event.type}:${event.entityId}:${crypto.randomUUID()}`
}

async function sendEventsEmail(
  { events, ids }: { events: [DigestEvent, ...DigestEvent[]]; ids: number[] },
  recipientId: number,
  congregation: CongregationInfo,
  congregationId: number,
  mail: boolean,
): Promise<EventSendResult> {
  // One type throughout: a batch's events share it.
  const [event] = events
  const source = digestSource(ids, event)
  if (recipientId === 0) {
    // recipientId=0 means resolve by role — role-based debounced notifications.
    const config = NOTIFICATION_TYPES[event.type]
    if (!config || !('recipientRole' in config) || !config.recipientRole) {
      // Type is not registered (drift after a rename) or lacks a recipientRole:
      // no way to deliver. Permanent failure so the drift surfaces in the DB.
      logger.error('Digest event references unresolvable role config', { type: event.type })
      return 'permanent-failure'
    }
    const recipients = await resolveRoleRecipients(unscopedDb, congregationId, config.recipientRole, event.type)
    // Empty recipient list is not a failure — the definition is valid, just
    // nobody eligible. `delivered` for accounting purposes.
    let result: EventSendResult = 'delivered'
    for (const { mailOff, ...recipient } of recipients) {
      try {
        const status = await sendNotificationToUser(event.type, [event.payload], recipient, congregation, {
          source,
          mail: mail && !mailOff,
        })
        if (status === 'permanent-failure') result = 'permanent-failure'
      } catch (error) {
        // Per-recipient catch mirrors the instant role-fan-out. One recipient's
        // transient mailer failure must not abort the fan-out — the earlier
        // recipients already received the email, and the caller can't undo
        // that even if we throw. Log and continue; the surrounding digest
        // loop still records a per-event failure through the result flag.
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

  const user = await unscopedDb.userAccount.findFirst({
    where: { id: recipientId, congregationId, ...notificationRecipientFilter },
    select: { id: true, email: true, firstname: true, locale: true, member: { select: { firstname: true } } },
  })

  if (!user) {
    // Recipient was deactivated/deleted between flush-settled and the digest
    // job firing. Not a render failure — no row flip — but worth a warn so
    // this is distinguishable from a delivery no-op.
    logger.warn('Digest event skipped: recipient not found or inactive', {
      notificationType: event.type,
      recipientId,
      congregationId,
    })
    return 'delivered'
  }

  // The same preference the role branch reads: it turns the e-mail off, never the bell.
  const disabled = await isNotificationDisabledForUser(unscopedDb, user.id, congregationId, event.type)

  return await sendNotificationToUser(
    event.type,
    events.map(each => each.payload),
    { userId: user.id, email: user.email, firstname: displayFirstname(user), locale: user.locale },
    congregation,
    { source, mail: mail && !disabled },
  )
}

// Each recipient is written to in their own language (the congregation's unless they chose one); the
// enclosing worker context keeps the congregation's timezone.
function sendNotificationToUser(
  notificationType: string,
  payloadsJson: string[],
  recipient: ResolvedRecipient,
  congregation: CongregationInfo,
  delivery: Delivery,
): Promise<EventSendResult> {
  return runWithLocale(accountLocale(recipient, congregation.locale), () =>
    renderAndSend(notificationType, payloadsJson, recipient, congregation, delivery),
  )
}

async function renderAndSend(
  notificationType: string,
  payloadsJson: string[],
  recipient: ResolvedRecipient,
  congregation: CongregationInfo,
  delivery: Delivery,
): Promise<EventSendResult> {
  // Parse-and-render is the "permanent" surface: bad JSON, unregistered type,
  // or invalid payload can never deliver — surface as errors and mark the
  // event failed. A template callback throwing (`renderEmail: (ctx) => ...`
  // dereferencing a nullable field) is a programmer bug — it propagates to
  // BullMQ so the job goes red and the drift is visible.
  let payloads: unknown[]
  try {
    payloads = payloadsJson.map(json => JSON.parse(json))
  } catch (error) {
    logger.error('Invalid JSON payload for notification', {
      notificationType,
      userId: recipient.userId,
      error,
    })
    return 'permanent-failure'
  }

  // Behind the bell first, whatever happens to the e-mail. A failed write costs the bell this notice, never the e-mail.
  try {
    await recordInbox(unscopedDb, {
      congregationId: congregation.id,
      userId: recipient.userId,
      type: notificationType,
      payloads,
      source: delivery.source,
    })
  } catch (error) {
    logger.error('Notification not put behind the bell', { notificationType, userId: recipient.userId, error })
  }
  if (!delivery.mail) return 'delivered'

  const { subject, react } =
    payloads.length === 1
      ? renderNotificationEmail(notificationType, payloads[0], recipient, congregation)
      : renderBatchEmail(notificationType, payloads, recipient, congregation)
  if (!react) {
    // Renderer returned null: either unregistered type or the payload failed
    // its Zod schema. Both mean drift between producer and definition.
    logger.error('No email template for notification type', { notificationType, userId: recipient.userId })
    return 'permanent-failure'
  }

  // Transient mailer failures propagate; callers decide how to react. The
  // single-recipient instant path re-throws to trigger a BullMQ retry with
  // backoff; the multi-recipient digest and role-fan-out paths catch here
  // to avoid re-mailing recipients that already succeeded on retry.
  await sendEmail({ to: recipient.email, from: congregation.emailFrom, subject, react })

  return 'delivered'
}
