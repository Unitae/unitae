import crypto from 'node:crypto'
import type { CalendarFeedToken, UserAccount } from '~/database/generated/client'
import { hashToken } from '~/shared/auth/crypto.server'
import { unscopedDb as db } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'

/**
 * Makes the account's feed token and returns it, the only time it is in the clear: the database keeps its SHA-256,
 * as it keeps reset tokens, so a read of the database gives no working address.
 */
export async function createCalendarFeedToken(userId: number): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url')

  await db.calendarFeedToken.deleteMany({ where: { userId } })
  await db.calendarFeedToken.create({ data: { token: hashToken(token), userId } })

  return token
}

export async function revokeCalendarFeedToken(userId: number): Promise<void> {
  await db.calendarFeedToken.deleteMany({ where: { userId } })
}

/** The account's feed token record: its hash, never the address. */
export function getCalendarFeedToken(userId: number): Promise<CalendarFeedToken | null> {
  return db.calendarFeedToken.findUnique({ where: { userId } })
}

type UserWithMember = UserAccount & { member: { firstname: string | null; lastname: string | null } | null }

export async function findUserByCalendarFeedToken(
  token: string,
): Promise<{ tokenId: number; user: UserWithMember } | null> {
  const record = await db.calendarFeedToken.findUnique({
    where: { token: hashToken(token) },
    include: { user: { include: { member: { select: { firstname: true, lastname: true } } } } },
  })

  // A deactivated or anonymized account's link finds nobody, as its sign-in does: the feed holds its assignments and the
  // private events of its audiences.
  if (record == null || !record.user.active || record.user.anonymizedAt != null) return null
  return { tokenId: record.id, user: record.user }
}

export function touchCalendarFeedToken(tokenId: number): void {
  db.calendarFeedToken.update({ where: { id: tokenId }, data: { lastUsedAt: new Date() } }).catch(error => {
    logger.warn(`Failed to update calendar feed token lastUsedAt for id=${tokenId}: ${String(error)}`)
  })
}
