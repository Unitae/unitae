import type { TransactionClient } from '~/shared/infra/db.server'
import type { InboxReader } from './inbox.server'

/** How a notice reaches its reader besides the bell. */
export const NOTICE_CHANNELS = ['email', 'push'] as const
export type NoticeChannel = (typeof NOTICE_CHANNELS)[number]

export interface UserPreference {
  notificationType: string
  /** Whether it is e-mailed. */
  enabled: boolean
  /** Whether it is pushed to the account's devices. */
  push: boolean
}

export async function getUserPreferences(db: TransactionClient, userId: number): Promise<UserPreference[]> {
  const preferences = await db.notificationPreference.findMany({
    where: { userId },
    select: { notificationType: true, enabled: true, push: true },
  })

  return preferences
}

/** Turns one channel of a notice on or off for the account; the other keeps its choice. */
export async function togglePreference(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  notificationType: string,
  on: boolean,
  channel: NoticeChannel,
): Promise<void> {
  const choice = channel === 'email' ? { enabled: on } : { push: on }
  await db.notificationPreference.upsert({
    where: {
      userId_notificationType_congregationId: {
        userId,
        notificationType,
        congregationId,
      },
    },
    create: {
      userId,
      notificationType,
      congregationId,
      ...choice,
    },
    update: choice,
  })
}

/**
 * Whether the account's pushes hide their detail ("Hide details"); null when the account is not found (in this
 * congregation), for each caller to choose: a push then hides (a privacy choice unknown is kept), the page shows the
 * switch off.
 */
export async function pushHidesDetailsOf(db: TransactionClient, reader: InboxReader): Promise<boolean | null> {
  const account = await db.userAccount.findFirst({
    where: { id: reader.userId, congregationId: reader.congregationId },
    select: { pushHidesDetails: true },
  })
  return account?.pushHidesDetails ?? null
}

/**
 * "Hide details": the account's pushes say only "Unitae" and "New notification", on every device.
 * Saved at once; false when nothing was saved (the account not found), for the page to say so.
 */
export async function setPushHidesDetails(db: TransactionClient, reader: InboxReader, hide: boolean): Promise<boolean> {
  const { count } = await db.userAccount.updateMany({
    where: { id: reader.userId, congregationId: reader.congregationId },
    data: { pushHidesDetails: hide },
  })
  return count === 1
}
