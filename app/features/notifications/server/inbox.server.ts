import type { Prisma } from '~/database/generated/client'
import { inboxCutoff } from '~/features/notifications/model/inbox.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { renderInboxLine } from './render-notification-email.server'

const logger = createLogger('notification-inbox')

/** Whose bell: an account of a congregation. */
export interface InboxReader {
  congregationId: number
  userId: number
}

/** A notice, or a batch told together, as it left the pipeline for one reader. */
export interface InboxDelivery extends InboxReader {
  type: string
  payloads: unknown[]
  /** What it was written for (`event:<ids>`, `job:<id>`): written again after a failure, it stays one row. */
  source: string
}

/** Puts a delivered notice behind its reader's bell, once per source. */
export async function recordInbox(db: TransactionClient, delivery: InboxDelivery): Promise<void> {
  await db.inboxNotification.createMany({
    data: [
      {
        congregationId: delivery.congregationId,
        userId: delivery.userId,
        type: delivery.type,
        payloads: delivery.payloads as Prisma.InputJsonValue[],
        source: delivery.source,
      },
    ],
    skipDuplicates: true,
  })
}

/**
 * As recordInbox, for the delivery worker. False, and nothing written, for a notice the bell cannot word (its type
 * unregistered, a payload its definition no longer reads): drift, never sent. When the e-mail goes too (`alone` false),
 * a failed write is logged and costs the bell this notice only; when the bell is the only channel, it throws, for the
 * delivery to be retried or marked failed.
 */
export async function keepForInbox(
  db: TransactionClient,
  delivery: InboxDelivery,
  { alone }: { alone: boolean },
): Promise<boolean> {
  const context = { type: delivery.type, userId: delivery.userId, congregationId: delivery.congregationId }
  if (renderInboxLine(delivery.type, delivery.payloads) == null) {
    logger.error('Notification cannot be worded: not sent', { ...context, source: delivery.source })
    return false
  }
  if (alone) {
    await recordInbox(db, delivery)
    return true
  }
  try {
    await recordInbox(db, delivery)
  } catch (error) {
    logger.error('Notification not put behind the bell', { ...context, source: delivery.source, error })
  }
  return true
}

/** Marks one of the reader's notices read; another person's is left as it is. */
export async function markInboxRead(db: TransactionClient, reader: InboxReader, id: number): Promise<void> {
  await db.inboxNotification.updateMany({
    where: { id, userId: reader.userId, congregationId: reader.congregationId, readAt: null },
    data: { readAt: new Date() },
  })
}

/** "Mark all as read": every unread notice of the reader. */
export async function markAllInboxRead(db: TransactionClient, reader: InboxReader): Promise<void> {
  await db.inboxNotification.updateMany({
    where: { userId: reader.userId, congregationId: reader.congregationId, readAt: null },
    data: { readAt: new Date() },
  })
}

/** Forgets every congregation's notices older than the bell keeps them. Run by the notifications' cleanup. */
export async function deleteOldInbox(db: TransactionClient, now: Date): Promise<number> {
  const { count } = await db.inboxNotification.deleteMany({ where: { createdAt: { lt: inboxCutoff(now) } } })
  return count
}
