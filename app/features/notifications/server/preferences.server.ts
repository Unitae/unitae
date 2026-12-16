import type { TransactionClient } from '~/shared/infra/db.server'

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
