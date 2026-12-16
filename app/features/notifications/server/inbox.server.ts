import { INBOX_KEPT_DAYS } from '~/features/notifications/model/inbox.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'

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
        payloads: delivery.payloads as never,
        source: delivery.source,
      },
    ],
    skipDuplicates: true,
  })
}

/** As recordInbox, for the delivery worker: a failed write is logged and costs the bell this notice, never its e-mail. */
export async function keepForInbox(db: TransactionClient, delivery: InboxDelivery): Promise<void> {
  try {
    await recordInbox(db, delivery)
  } catch (error) {
    logger.error('Notification not put behind the bell', { type: delivery.type, userId: delivery.userId, error })
  }
}

/** Marks one of the reader's notices read; another person's is left as it is. */
export async function markInboxRead(db: TransactionClient, reader: InboxReader, id: number): Promise<void> {
  await db.inboxNotification.updateMany({
    where: { id, userId: reader.userId, congregationId: reader.congregationId, readAt: null },
    data: { readAt: new Date() },
  })
}

/** « Tout marquer comme lu »: every unread notice of the reader. */
export async function markAllInboxRead(db: TransactionClient, reader: InboxReader): Promise<void> {
  await db.inboxNotification.updateMany({
    where: { userId: reader.userId, congregationId: reader.congregationId, readAt: null },
    data: { readAt: new Date() },
  })
}

/** Forgets every congregation's notices older than the bell keeps them. Run by the notifications' cleanup. */
export async function deleteOldInbox(db: TransactionClient, now: Date): Promise<number> {
  const before = new Date(now.getTime() - INBOX_KEPT_DAYS * 86_400_000)
  const { count } = await db.inboxNotification.deleteMany({ where: { createdAt: { lt: before } } })
  return count
}
