import { createHash } from 'node:crypto'
import { deviceOf } from '~/features/notifications/model/push-device'
import { isPushEndpoint } from '~/features/notifications/model/push-endpoint'
import * as m from '~/i18n/paraglide/messages'
import { ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { InboxReader } from './inbox.server'

/** The most devices an account keeps: subscribing past it lets the one turned on longest ago go. */
export const MAX_PUSH_DEVICES = 10

/** A browser's push subscription, as the page sends it. */
export interface PushSubscriptionInput {
  endpoint: string
  p256dh: string
  auth: string
  /** The public key the browser subscribed with. */
  vapidKey: string
  userAgent: string | null
}

/** What the page compares with its own browser's subscription: the endpoint itself never leaves the server. */
export function endpointHash(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex')
}

/**
 * Makes this browser one of the reader's devices. Its endpoint names the browser: subscribed before by another account
 * of the congregation, it moves to this one, so the previous reader's notices stop arriving there. Saved again by the
 * same reader, it keeps the day it was turned on. Refused when the endpoint is not a push service's, or the browser
 * subscribed with other keys than the instance's (`instanceKey`): pushes could never reach it.
 */
export async function registerPushDevice(
  db: TransactionClient,
  reader: InboxReader,
  input: PushSubscriptionInput,
  instanceKey: string,
): Promise<void> {
  if (!isPushEndpoint(input.endpoint)) throw new ValidationError('endpoint', m.push_error_endpoint())
  if (input.vapidKey !== instanceKey) throw new ValidationError('vapidKey', m.push_failed())
  const { browser, os } = deviceOf(input.userAgent)
  const where = { congregationId_endpoint: { congregationId: reader.congregationId, endpoint: input.endpoint } }
  const existing = await db.pushDevice.findUnique({ where, select: { userId: true } })
  const fields = {
    userId: reader.userId,
    p256dh: input.p256dh,
    auth: input.auth,
    vapidKey: input.vapidKey,
    browser,
    os,
  }
  // Another account's until now: a new device for this one.
  const renewed = existing?.userId === reader.userId ? {} : { createdAt: new Date(), lastPushAt: null }
  await db.pushDevice.upsert({
    where,
    create: {
      endpoint: input.endpoint,
      endpointHash: endpointHash(input.endpoint),
      congregationId: reader.congregationId,
      ...fields,
    },
    update: { ...fields, ...renewed },
  })
  const kept = await db.pushDevice.findMany({
    where: { userId: reader.userId, congregationId: reader.congregationId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: MAX_PUSH_DEVICES,
    select: { id: true },
  })
  if (kept.length > 0) {
    await db.pushDevice.deleteMany({
      where: { id: { in: kept.map(({ id }) => id) }, congregationId: reader.congregationId },
    })
  }
}

/** Removes one of the reader's devices; another person's is left as it is. */
export async function removePushDevice(db: TransactionClient, reader: InboxReader, id: number): Promise<void> {
  await db.pushDevice.deleteMany({ where: { id, userId: reader.userId, congregationId: reader.congregationId } })
}

/** Removes this browser from the reader's devices, by its endpoint: it turned push off. */
export async function removePushEndpoint(db: TransactionClient, reader: InboxReader, endpoint: string): Promise<void> {
  await db.pushDevice.deleteMany({ where: { endpoint, userId: reader.userId, congregationId: reader.congregationId } })
}

/** Removes every device of the reader: an administrator invalidated their password, nothing is pushed to their browsers. */
export async function removeAccountPushDevices(db: TransactionClient, reader: InboxReader): Promise<void> {
  await db.pushDevice.deleteMany({ where: { userId: reader.userId, congregationId: reader.congregationId } })
}

/** Forgets a device its push service no longer knows (it answered 404 or 410), or that can no longer be pushed to. */
export async function forgetPushDevice(
  db: TransactionClient,
  device: { id: number; congregationId: number },
): Promise<void> {
  await db.pushDevice.deleteMany({ where: { id: device.id, congregationId: device.congregationId } })
}
