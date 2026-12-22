import type { NotificationEvent } from '~/database/generated/client'
import { unscopedDb } from '~/shared/infra/db.server'
import { type EmailJobData, emailQueue } from '~/shared/infra/email-queue.server'
import { createLogger } from '~/shared/infra/logger.server'
import { noticeExpiresAt } from './notification-types.server'

const logger = createLogger('notifications')

export interface FlushResult {
  eventsProcessed: number
  /** Of those, the ones that waited until they were no longer worth sending (`expiresAt`): dropped, not sent. */
  eventsExpired: number
  emailsEnqueued: number
  /** Digests the queue refused: their events are pending again, and the next pass tries them. */
  digestsRefused: number
}

export type NotificationEventRow = NotificationEvent

interface Digest {
  /**
   * Deterministic: the same events make the same job, so a queue that already holds it takes no second copy. No colon:
   * BullMQ refuses the job.
   */
  jobId: string
  eventIds: number[]
  data: EmailJobData & { type: 'notification-digest' }
}

// Processes settled debounced notifications: groups them into digests and queues one e-mail job per digest.
//
// The claim (the rows marked sent) commits before anything is queued. A failed commit therefore queues nothing and
// the events wait for the next pass. A digest the queue refuses puts its events back to pending, so the next pass
// sends it. A crash between the commit and the queue loses that pass's digests; it is the one case left, and it
// leaves no duplicate.
export async function flushSettledNotifications(): Promise<FlushResult> {
  const now = new Date()
  const digests: Digest[] = []
  let expired: NotificationEventRow[] = []

  const eventsProcessed = await unscopedDb.$transaction(async tx => {
    const settledEvents = await settledRows(tx, now)
    if (settledEvents.length === 0) return 0

    const split = splitExpired(settledEvents, now)
    expired = split.expired
    if (expired.length > 0) {
      await tx.notificationEvent.updateMany({
        where: { id: { in: expired.map(e => e.id) } },
        data: { status: 'cancelled', processedAt: now },
      })
    }

    // Group by (congregationId, recipientId or recipientRole, type family)
    for (const [, events] of groupEvents(split.live)) digests.push(digestOf(events))

    if (split.live.length > 0) {
      await tx.notificationEvent.updateMany({
        where: { id: { in: split.live.map(e => e.id) } },
        data: { status: 'sent', processedAt: now },
      })
    }
    return settledEvents.length
  })

  if (expired.length > 0) {
    // Normally only a pass that fell behind (the cron stopped, refused digests back to pending) finds any: worth seeing.
    // `cancelled` is also what a newer notice does to an older one, so this line is what tells an expiry apart.
    logger.warn('Dropped notices that waited until they were no longer worth sending', {
      eventsExpired: expired.length,
      types: [...new Set(expired.map(e => e.type))],
      congregationIds: [...new Set(expired.map(e => e.congregationId))],
      eventIds: expired.map(e => e.id),
    })
  }

  const emailsEnqueued = await enqueueDigests(digests)
  const digestsRefused = digests.length - emailsEnqueued

  if (eventsProcessed > 0) {
    logger.info('Flushed settled notifications', {
      eventsProcessed,
      eventsExpired: expired.length,
      emailsEnqueued,
      digestsRefused,
    })
  }

  return { eventsProcessed, eventsExpired: expired.length, emailsEnqueued, digestsRefused }
}

/** The settled notices still worth sending at `now`, and those past their definition's `expiresAt`. */
function splitExpired(
  events: NotificationEventRow[],
  now: Date,
): { live: NotificationEventRow[]; expired: NotificationEventRow[] } {
  const live: NotificationEventRow[] = []
  const expired: NotificationEventRow[] = []
  for (const event of events) {
    const expiresAt = noticeExpiresAt(event)
    if (expiresAt != null && expiresAt <= now) expired.push(event)
    else live.push(event)
  }
  return { live, expired }
}

function digestOf(events: NotificationEventRow[]): Digest {
  const first = events[0]
  const eventIds = events.map(e => e.id)
  return {
    jobId: `notification-digest-${eventIds.join('-')}`,
    eventIds,
    data: {
      type: 'notification-digest',
      congregationId: first.congregationId,
      recipientId: first.recipientId ?? 0,
      events: events.map(e => ({
        type: e.type,
        entityType: e.entityType,
        entityId: e.entityId,
        payload: e.payload,
      })),
      notificationEventIds: eventIds,
    },
  }
}

/** Queues each digest; the ones the queue refuses go back to pending. Returns how many were queued. */
async function enqueueDigests(digests: Digest[]): Promise<number> {
  const refused: Digest[] = []
  for (const digest of digests) {
    try {
      await emailQueue.add('notification-digest', digest.data, { jobId: digest.jobId })
    } catch (error) {
      logger.error('Could not queue a notification digest; its events wait for the next pass', {
        error,
        jobId: digest.jobId,
        eventCount: digest.eventIds.length,
      })
      refused.push(digest)
    }
  }
  if (refused.length > 0) {
    await releaseClaims(refused.flatMap(digest => digest.eventIds))
  }
  return digests.length - refused.length
}

async function releaseClaims(eventIds: number[]): Promise<void> {
  try {
    await unscopedDb.notificationEvent.updateMany({
      where: { id: { in: eventIds }, status: 'sent' },
      data: { status: 'pending', processedAt: null },
    })
  } catch (error) {
    // The rows stay sent: those digests are then lost, which is logged here so it can be seen.
    logger.error('Could not release notification events after a failed queue', { error, eventIds })
  }
}

const PAGE = 500
/** At most this many pages a pass: the rest waits for the next minute. */
const PAGES = 20

type Tx = Parameters<Parameters<typeof unscopedDb.$transaction>[0]>[0]

/**
 * The settled notices, a page at a time until a page is short: those leaving at one moment (a night's, told in one
 * e-mail each) are never split between two passes by a page's end, but at the last page's. Locked for this pass.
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
      ORDER BY "congregationId", "createdAt", "id"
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
