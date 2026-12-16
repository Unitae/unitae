import { browserOf, type PushDeviceView, systemOf } from '~/features/notifications/model/push-device'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { InboxReader } from './inbox.server'

/** The reader's devices, the newest first. */
export async function pushDevicesOf(db: TransactionClient, reader: InboxReader): Promise<PushDeviceView[]> {
  const rows = await db.pushDevice.findMany({
    where: { userId: reader.userId, congregationId: reader.congregationId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, browser: true, os: true, endpointHash: true, createdAt: true, lastPushAt: true },
  })
  return rows.map(row => ({
    ...row,
    browser: browserOf(row.browser),
    os: systemOf(row.os),
    createdAt: row.createdAt.toISOString(),
    lastPushAt: row.lastPushAt?.toISOString() ?? null,
  }))
}

/** Where a notice is pushed to for an account: its devices, with what signs and encrypts for each. */
export function pushTargetsOf(db: TransactionClient, reader: InboxReader) {
  return db.pushDevice.findMany({
    where: { userId: reader.userId, congregationId: reader.congregationId },
    orderBy: { id: 'asc' },
    select: { id: true, endpoint: true, p256dh: true, auth: true, vapidKey: true },
  })
}
