import { INBOX_KEPT_DAYS, type InboxItemView, type InboxWhen } from '~/features/notifications/model/inbox.type'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf, daysBetween } from '~/shared/utils/calendar-day'
import type { InboxReader } from './inbox.server'
import { renderInboxLine } from './render-notification-email.server'

/** The most notices the bell lists: past it, the oldest wait for the cleanup. */
const SHOWN = 100

/**
 * The reader's notices behind the bell, the newest first, worded now in their language. One that can no longer be
 * worded (its type gone, its payload no longer read) is left out.
 */
export async function inboxOf(
  db: TransactionClient,
  reader: InboxReader,
  { now, timeZone }: { now: Date; timeZone: string },
): Promise<InboxItemView[]> {
  const rows = await db.inboxNotification.findMany({
    where: {
      userId: reader.userId,
      congregationId: reader.congregationId,
      createdAt: { gte: new Date(now.getTime() - INBOX_KEPT_DAYS * 86_400_000) },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: SHOWN,
    select: { id: true, type: true, payloads: true, readAt: true, createdAt: true },
  })
  const today = dayOf(now, timeZone)
  return rows.flatMap(row => {
    const line = renderInboxLine(row.type, Array.isArray(row.payloads) ? row.payloads : [])
    if (line == null) return []
    const when = whenOf(daysBetween(dayOf(row.createdAt, timeZone), today))
    return [
      {
        id: row.id,
        category: row.type.split('.')[0] ?? row.type,
        ...line,
        when,
        time: timeOf(row.createdAt, when, timeZone),
        read: row.readAt != null,
      },
    ]
  })
}

/** The number on the bell. */
export function unreadInboxCount(db: TransactionClient, reader: InboxReader): Promise<number> {
  return db.inboxNotification.count({
    where: { userId: reader.userId, congregationId: reader.congregationId, readAt: null },
  })
}

function whenOf(daysAgo: number): InboxWhen {
  if (daysAgo <= 0) return 'today'
  return daysAgo < 7 ? 'week' : 'earlier'
}

function timeOf(date: Date, when: InboxWhen, timeZone: string): string {
  const format: Intl.DateTimeFormatOptions =
    when === 'today'
      ? { hour: '2-digit', minute: '2-digit' }
      : when === 'week'
        ? { weekday: 'short' }
        : { day: 'numeric', month: 'short' }
  return new Intl.DateTimeFormat(getLocale(), { ...format, timeZone }).format(date)
}
