import { createHash } from 'node:crypto'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import { unscopedDb } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { sendEmail } from '~/shared/infra/mailer.server'
import { accountLocale, runWithLocale } from '~/shared/utils/locale-scope.server'
import { keepForInbox } from './inbox.server'
import { pushNotice } from './push-notice.server'
import { renderBatchEmail, renderNotificationEmail } from './render-notification-email.server'
import type { ResolvedRecipient } from './resolve-recipients.server'

const logger = createLogger('notification-email')

/**
 * How a notice reaches one recipient: always behind their bell, once per `source`; by e-mail unless `mail` is false
 * (they turned its e-mail off, or the congregation is a visitor's demo copy); to their devices unless `push` is false
 * (the same, for push).
 */
export interface Delivery {
  source: string
  mail: boolean
  push: boolean
  /** Called once an e-mail has left (the mailer accepted it). */
  onMailed?: () => void
}

// Return value of the per-event send loop.
// - `delivered`: sendEmail returned successfully, OR the send was a
//   deliberate no-op (recipient not found; e-mail turned off or a demo copy,
//   the bell written). The DB row keeps its current status.
// - `permanent-failure`: the render layer refused to emit (unregistered type
//   or Zod-invalid payload). The digest tracks these ids and flips their DB
//   row to `status: 'failed'`. Callers ALSO coerce transient mailer failures
//   to this value from their catch blocks — semantically they're different
//   (render vs. delivery) but both need the row flipped and are logged with
//   distinct messages, so tracking one shared value keeps the return type
//   narrow. Transient mailer failures propagate out of deliverNotice
//   as thrown errors; each caller decides whether to rethrow (the job
//   retries) or to log and go on with the other recipients.
export type EventSendResult = 'delivered' | 'permanent-failure'

/**
 * A notice, or a batch told together, to one recipient: behind their bell, then pushed to their devices (only when the
 * bell's row is new, so a delivery run again pushes once), then e-mailed. Each recipient is written to in their own
 * language (the congregation's unless they chose one); the enclosing worker context keeps the congregation's timezone.
 */
export function deliverNotice(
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
  // Parse-and-render is the "permanent" surface: bad JSON, unregistered type or invalid payload never delivers (marked
  // failed). A template callback throwing is a programmer bug: it propagates to BullMQ, so the drift is visible.
  let payloads: unknown[]
  try {
    payloads = payloadsJson.map(json => JSON.parse(json))
  } catch (error) {
    logger.error('Invalid JSON payload for notification', { notificationType, userId: recipient.userId, error })
    return 'permanent-failure'
  }

  // Behind the bell first, whatever happens to the e-mail. A notice the bell cannot word is drift: it is never sent.
  const notice = { congregationId: congregation.id, userId: recipient.userId, type: notificationType, payloads }
  const kept = await keepForInbox(unscopedDb, { ...notice, source: delivery.source }, { alone: !delivery.mail })
  if (kept === false) return 'permanent-failure'
  // A push never fails the delivery: the bell has it.
  if (delivery.push && kept.inboxId != null)
    await pushNotice(unscopedDb, { ...notice, inboxId: kept.inboxId }, congregation)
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

  // Transient mailer failures propagate; callers decide how to react. A single-recipient instant job, and a digest that
  // has mailed nothing yet, rethrow so BullMQ retries; an instant role fan-out, and a digest that has mailed someone,
  // log the failure and go on.
  // A job may still run again after a send whose answer was lost, or when the worker stopped halfway: for 24 hours the
  // key keeps a second copy from leaving.
  await sendEmail(
    { to: recipient.email, from: congregation.emailFrom, subject, react },
    {
      idempotencyKey: emailKey(delivery.source, recipient.userId, congregation),
      about: {
        notificationType,
        congregationId: congregation.id,
        userId: recipient.userId,
        source: delivery.source,
      },
    },
  )
  delivery.onMailed?.()

  return 'delivered'
}

/**
 * The same for each run of one delivery to one recipient, and for nothing else (a digest without event ids has a random
 * source, so a new key each run). The congregation's address is part of it: two instances may share a Resend account,
 * and number their congregations and notices alike. Hashed, since a batch's source lists every one of its notices.
 */
function emailKey(source: string, userId: number, congregation: Pick<CongregationInfo, 'id' | 'baseUrl'>): string {
  const delivery = JSON.stringify([congregation.baseUrl, congregation.id, userId, source])
  return `notice/${createHash('sha256').update(delivery).digest('hex')}`
}
