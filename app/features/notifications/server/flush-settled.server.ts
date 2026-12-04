import type { NotificationEvent } from '~/database/generated/client'
import { unscopedDb } from '~/shared/infra/db.server'
import { emailQueue } from '~/shared/infra/email-queue.server'
import { createLogger } from '~/shared/infra/logger.server'

const logger = createLogger('notifications')

export interface FlushResult {
  eventsProcessed: number
  emailsEnqueued: number
}

export type NotificationEventRow = NotificationEvent

// Processes settled debounced notifications: groups them into digests and pushes to emailQueue
export async function flushSettledNotifications(): Promise<FlushResult> {
  const now = new Date()
  let eventsProcessed = 0
  let emailsEnqueued = 0

  // Use a transaction with raw SQL FOR UPDATE SKIP LOCKED to prevent concurrent processing
  await unscopedDb.$transaction(async tx => {
    const settledEvents = await settledRows(tx, now)

    if (settledEvents.length === 0) return

    eventsProcessed = settledEvents.length

    // Group by (congregationId, recipientId or recipientRole, type family)
    const groups = groupEvents(settledEvents)

    for (const [_groupKey, events] of groups) {
      const first = events[0]

      await emailQueue.add('notification-digest', {
        type: 'notification-digest',
        congregationId: first.congregationId,
        recipientId: first.recipientId ?? 0,
        events: events.map(e => ({
          type: e.type,
          entityType: e.entityType,
          entityId: e.entityId,
          payload: e.payload,
        })),
        notificationEventIds: events.map(e => e.id),
      })

      emailsEnqueued++
    }

    // Mark all processed events as sent
    const eventIds = settledEvents.map(e => e.id)
    await tx.notificationEvent.updateMany({
      where: { id: { in: eventIds } },
      data: { status: 'sent', processedAt: now },
    })
  })

  if (eventsProcessed > 0) {
    logger.info('Flushed settled notifications', { eventsProcessed, emailsEnqueued })
  }

  return { eventsProcessed, emailsEnqueued }
}

const PAGE = 500
/** At most this many pages a pass: the rest waits for the next minute. */
const PAGES = 20

type Tx = Parameters<Parameters<typeof unscopedDb.$transaction>[0]>[0]

/**
 * The settled notices, a page at a time until a page is short: those leaving at one moment (a night's, told in one
 * e-mail each, D82) are never split between two passes by a page's end, but at the last page's. Locked for this pass.
 */
export async function settledRows(tx: Pick<Tx, '$queryRaw'>, now: Date): Promise<NotificationEventRow[]> {
  const rows: NotificationEventRow[] = []
  for (let page = 0; page < PAGES; page++) {
    const taken = rows.map(row => row.id)
    const next = await tx.$queryRaw<NotificationEventRow[]>`
      SELECT * FROM "NotificationEvent"
      WHERE "status" = 'pending'
        AND "debounceUntil" IS NOT NULL
        AND "debounceUntil" <= ${now}
        AND NOT ("id" = ANY(${taken}))
      ORDER BY "congregationId", "createdAt"
      LIMIT ${PAGE}
      FOR UPDATE SKIP LOCKED
    `
    rows.push(...next)
    if (next.length < PAGE) break
  }
  return rows
}

// Groups events by congregation + recipient + type family (e.g., 'board', 'attribution')
export function groupEvents(events: NotificationEventRow[]): Map<string, NotificationEventRow[]> {
  const groups = new Map<string, NotificationEventRow[]>()

  for (const event of events) {
    const typeFamily = event.type.split('.')[0]
    const recipientPart = event.recipientId != null ? `user:${event.recipientId}` : `role:${event.recipientRole ?? ''}`
    const groupKey = `${event.congregationId}:${recipientPart}:${typeFamily}`

    const group = groups.get(groupKey)
    if (group) {
      group.push(event)
    } else {
      groups.set(groupKey, [event])
    }
  }

  return groups
}
