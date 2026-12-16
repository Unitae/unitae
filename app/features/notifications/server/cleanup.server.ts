import { unscopedDb } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'
import { deleteOldInbox } from './inbox.server'

// Cleans up old notification events to keep the table small, and the bell's old notices.
// sent/cancelled: 7 days, failed: 30 days. The bell's notices go after 90 days (deleteOldInbox).
export async function cleanupNotificationEvents(): Promise<number> {
  const sevenDaysAgo = new Date()
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)

  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

  const sentCancelled = await unscopedDb.notificationEvent.deleteMany({
    where: {
      status: { in: ['sent', 'cancelled'] },
      processedAt: { lt: sevenDaysAgo },
    },
  })

  const failed = await unscopedDb.notificationEvent.deleteMany({
    where: {
      status: 'failed',
      processedAt: { lt: thirtyDaysAgo },
    },
  })

  const inbox = await deleteOldInbox(unscopedDb, new Date())

  const total = sentCancelled.count + failed.count + inbox
  if (total > 0) {
    logger.info(
      `Cleaned up ${sentCancelled.count + failed.count} notification events (${sentCancelled.count} sent/cancelled, ${failed.count} failed) and ${inbox} notices behind the bell`,
    )
  }

  return total
}
