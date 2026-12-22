import type { NotificationTypeConfig } from '../model/notification-event.type'
import { NOTIFICATION_REGISTRY } from './registry.server'

// Routing config indexed by notification type. Consumed by `notify.server.ts`
// to decide debounce vs. cancellation vs. instant paths. Derived from the
// registry so definitions declare routing once at their source.
//
// Kept as a separate module (rather than inlined into `notify.server.ts`) so
// `notify`'s import graph does not pull React Email templates through the
// registry — templates only load in the worker path via
// `render-notification-email.server.tsx`.
export const NOTIFICATION_TYPES: Record<string, NotificationTypeConfig> = Object.fromEntries(
  [...NOTIFICATION_REGISTRY].map(([type, def]) => [type, def.routing]),
)

/**
 * When a waiting notice stops being true (its definition's `expiresAt`), or null when it keeps: a type without one, or a
 * payload it cannot read (delivery then fails on it loudly, as before).
 */
export function noticeExpiresAt(type: string, payload: string): Date | null {
  const definition = NOTIFICATION_REGISTRY.get(type)
  if (definition?.expiresAt == null) return null
  let raw: unknown
  try {
    raw = JSON.parse(payload)
  } catch {
    return null
  }
  const parsed = definition.payload.safeParse(raw)
  return parsed.success ? definition.expiresAt(parsed.data) : null
}
