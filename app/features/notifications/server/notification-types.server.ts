import { createLogger } from '~/shared/infra/logger.server'
import type { NotificationTypeConfig } from '../model/notification-event.type'
import { NOTIFICATION_REGISTRY } from './registry.server'

const logger = createLogger('notifications')

// What the pipeline reads of each type's definition, by type: the routing config `notify.server.ts` uses to decide
// debounce vs. cancellation vs. instant paths (derived from the registry, so definitions declare routing once at their
// source), and when a waiting notice expires, which the flush and the digest job read (noticeExpiresAt).
export const NOTIFICATION_TYPES: Record<string, NotificationTypeConfig> = Object.fromEntries(
  [...NOTIFICATION_REGISTRY].map(([type, def]) => [type, def.routing]),
)

/**
 * When a waiting notice is no longer worth sending (its definition's `expiresAt`), or null when it keeps: a type without
 * one, or a payload it cannot read (delivery then fails on it loudly, as before). An `expiresAt` that throws keeps the
 * notice too, logged: the flush reads every congregation's notices in one transaction, which a throw would stop for all.
 */
export function noticeExpiresAt(notice: { id?: number; type: string; payload: string }): Date | null {
  const definition = NOTIFICATION_REGISTRY.get(notice.type)
  if (definition?.expiresAt == null) return null
  let raw: unknown
  try {
    raw = JSON.parse(notice.payload)
  } catch {
    return null
  }
  const parsed = definition.payload.safeParse(raw)
  if (!parsed.success) return null
  try {
    return definition.expiresAt(parsed.data)
  } catch (error) {
    logger.error('Could not tell when a notice expires; it is kept and sent', {
      id: notice.id,
      type: notice.type,
      error,
    })
    return null
  }
}
