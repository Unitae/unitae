import { findNotificationRecipientsWithPermission, notificationRecipientFilter } from '~/shared/auth/permissions.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { Permission } from '~/shared/types/permission'
import { displayFirstname } from '~/shared/utils/display-name'

export interface ResolvedRecipient {
  userId: number
  email: string
  firstname: string | null
  // The language the account chose for itself; null = its congregation's.
  locale: string | null
}

/** A recipient of a notice, and the channels they turned off for it: the bell gets it either way. */
export interface NoticeRecipient extends ResolvedRecipient {
  mailOff: boolean
  pushOff: boolean
}

/** What a recipient's preference rows for a type (and its category's) turn off. No row means both stay on. */
function channelsOff(rows: { enabled: boolean; push: boolean }[]): { mailOff: boolean; pushOff: boolean } {
  return { mailOff: rows.some(row => !row.enabled), pushOff: rows.some(row => !row.push) }
}

/** The preference rows that turn a channel of this type off, for these accounts: the type's own, or its category's. */
function offRows(db: TransactionClient, congregationId: number, userIds: number[], notificationType: string) {
  return db.notificationPreference.findMany({
    where: {
      userId: { in: userIds },
      congregationId,
      OR: [{ enabled: false }, { push: false }],
      AND: [{ OR: [{ notificationType }, { notificationType: categoryWildcard(notificationType) }] }],
    },
    select: { userId: true, enabled: true, push: true },
  })
}

/** Everyone a role's notice reaches, each with the channels they turned off for it. */
export async function resolveRoleRecipients(
  db: TransactionClient,
  congregationId: number,
  recipientRole: string,
  notificationType: string,
): Promise<NoticeRecipient[]> {
  const users = await findNotificationRecipientsWithPermission(db, congregationId, recipientRole as Permission)
  if (users.length === 0) return []
  const rows = await offRows(
    db,
    congregationId,
    users.map(u => u.id),
    notificationType,
  )
  return users.map(u => ({
    userId: u.id,
    email: u.email,
    firstname: displayFirstname(u),
    locale: u.locale,
    ...channelsOff(rows.filter(row => row.userId === u.id)),
  }))
}

// 'board.document.created' → 'board.*'
export function categoryWildcard(notificationType: string): string {
  const dotIndex = notificationType.indexOf('.')
  if (dotIndex === -1) return `${notificationType}.*`
  return `${notificationType.substring(0, dotIndex)}.*`
}

/**
 * The account a notice is addressed to (`recipientId`), with the channels they turned off for it; null when it can no
 * longer receive notices (deactivated, deleted, of another congregation).
 */
export async function namedRecipient(
  db: TransactionClient,
  congregationId: number,
  recipientId: number,
  notificationType: string,
): Promise<NoticeRecipient | null> {
  const user = await db.userAccount.findFirst({
    where: { id: recipientId, congregationId, ...notificationRecipientFilter },
    select: { id: true, email: true, firstname: true, locale: true, member: { select: { firstname: true } } },
  })
  if (!user) return null
  return {
    userId: user.id,
    email: user.email,
    firstname: displayFirstname(user),
    locale: user.locale,
    ...channelsOff(await offRows(db, congregationId, [user.id], notificationType)),
  }
}
