import type { ReactNode } from 'react'
import type { InboxLine } from '~/features/notifications/model/notification-definition'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import { createLogger } from '~/shared/infra/logger.server'
import { NOTIFICATION_REGISTRY } from './registry.server'

const logger = createLogger('notification-render')

export interface RenderedNotification {
  subject: string
  react: ReactNode | null
}

interface Recipient {
  email: string
  firstname: string | null
}

// Returns `{subject: '', react: null}` when the type is unregistered or the
// payload fails the definition's schema — the worker treats those as
// permanent failures (logs error + marks the NotificationEvent row failed).
export function renderNotificationEmail(
  notificationType: string,
  payload: unknown,
  recipient: Recipient,
  congregation: CongregationInfo,
): RenderedNotification {
  const def = NOTIFICATION_REGISTRY.get(notificationType)
  if (!def) {
    logger.warn('Unregistered notification type', { notificationType })
    return { subject: '', react: null }
  }

  const parsed = def.payload.safeParse(payload)
  if (!parsed.success) {
    logger.warn('Invalid payload for notification', { notificationType, error: parsed.error.message })
    return { subject: '', react: null }
  }

  return {
    subject: def.subject(parsed.data),
    react: def.renderEmail({ payload: parsed.data, recipient, congregation }),
  }
}

/** What a notice shares with those told in the same e-mail (the definition's `batch`); null for one sent alone. */
export function batchKeyOf(notificationType: string, payloadJson: string): string | null {
  const def = NOTIFICATION_REGISTRY.get(notificationType)
  if (def?.batch == null) return null
  let payload: unknown
  try {
    payload = JSON.parse(payloadJson)
  } catch {
    // Sent alone: it fails there, and only itself.
    return null
  }
  const parsed = def.payload.safeParse(payload)
  return parsed.success ? def.batch.key(parsed.data) : null
}

/** Several notices of one type in one e-mail: batchKeyOf said they may. */
export function renderBatchEmail(
  notificationType: string,
  payloads: unknown[],
  recipient: Recipient,
  congregation: CongregationInfo,
): RenderedNotification {
  const def = NOTIFICATION_REGISTRY.get(notificationType)
  const parsed = payloads.map(payload => def?.payload.safeParse(payload))
  const valid = parsed.flatMap(each => (each?.success ? [each.data] : []))
  if (def?.batch == null || valid.length !== payloads.length) {
    logger.warn('Notifications cannot be told together', { notificationType, count: payloads.length })
    return { subject: '', react: null }
  }
  return {
    subject: def.batch.subject(valid),
    react: def.batch.renderEmail({ payloads: valid, recipient, congregation }),
  }
}

/**
 * What the bell shows of a notice, or of a batch told together, in the current language. Null when it can no longer be
 * worded: its type unregistered, a payload its definition no longer reads, or several of a type that tells none together.
 */
export function renderInboxLine(notificationType: string, payloads: unknown[]): InboxLine | null {
  const def = NOTIFICATION_REGISTRY.get(notificationType)
  if (def == null || payloads.length === 0) return null
  const parsed = payloads.map(payload => def.payload.safeParse(payload))
  const valid = parsed.flatMap(each => (each.success ? [each.data] : []))
  if (valid.length !== payloads.length) {
    logger.warn('Inbox notice can no longer be worded', { notificationType, count: payloads.length })
    return null
  }
  const [only] = valid
  if (valid.length === 1) return def.inbox(only)
  return def.batch == null ? null : def.batch.inbox(valid)
}
