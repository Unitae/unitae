import { sendNotification, WebPushError } from 'web-push'
import { isPushEndpoint } from '~/features/notifications/model/push-endpoint'
import * as m from '~/i18n/paraglide/messages'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { pushHidesDetailsOf } from './preferences.server'
import { pushTargetsOf } from './push-devices.queries'
import { forgetPushDevice } from './push-devices.server'
import { pushKeys } from './push-keys.server'
import { renderInboxLine } from './render-notification-email.server'

const logger = createLogger('notification-push')

/** What the service worker shows, and where a tap leads (the bell's link); `inboxId` marks it read there. */
export interface PushMessage {
  title: string
  body: string
  link: string
  inboxId: number
}

/** What a hidden push is titled: the app, never the congregation, whose name alone could say who its reader is. */
export const HIDDEN_TITLE = 'Unitae'

/** A push service keeps an undelivered message one day: a notice older than that is news no longer. */
const KEPT_SECONDS = 86_400
/** How long a push service may stay silent on one device. */
const DEVICE_TIMEOUT_MS = 10_000
/** How long all of a recipient's devices may take together, so pushes never hold the e-mail back long. */
const ALL_DEVICES_MS = 15_000
/**
 * Push services refuse payloads past about 4 KB once encrypted: the words are cut well before, in characters (a
 * non-Latin text takes more bytes, still within it at these lengths), never inside one.
 */
const TITLE_MAX = 200
const BODY_MAX = 1000
/** What a push service answers for a subscription that can no longer be reached: gone, or signed with other keys. */
const DEAD = new Set([401, 403, 404, 410])

function cut(text: string, max: number): string {
  const characters = Array.from(text)
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : text
}

/** Who signs the pushes: `UNITAE_PUSH_SUBJECT`, else the congregation's address when it is https, else the project's. */
export function pushSubjectOf(congregation: Pick<CongregationInfo, 'baseUrl'>): string {
  const configured = process.env.UNITAE_PUSH_SUBJECT
  if (configured) return configured
  return congregation.baseUrl.startsWith('https://') ? congregation.baseUrl : 'https://github.com/Unitae/unitae'
}

/**
 * Pushes a notice the bell just got to each of its reader's devices at once, in the current language, with the bell's
 * words, or only "Unitae" and "New notification" when the account hides details. Never fails the delivery, and gives up on the devices still silent after a while. A device that can no longer
 * be reached (its push service answers it is gone or signed with other keys, it subscribed with other keys, or its
 * address is not a push service's) is forgotten, and said; any other failure is logged and the device kept.
 */
export async function pushNotice(
  db: TransactionClient,
  notice: { congregationId: number; userId: number; type: string; payloads: unknown[]; inboxId: number },
  congregation: Pick<CongregationInfo, 'baseUrl'>,
): Promise<void> {
  const context = {
    type: notice.type,
    userId: notice.userId,
    congregationId: notice.congregationId,
    inboxId: notice.inboxId,
  }
  try {
    const targets = await pushTargetsOf(db, { congregationId: notice.congregationId, userId: notice.userId })
    if (targets.length === 0) return
    const line = renderInboxLine(notice.type, notice.payloads)
    if (line == null) return
    const keys = await pushKeys()
    // "Hide details": the push says only "Unitae" and "New notification", not even the congregation's name (on the lock
    // screen and
    // everywhere else); the tap still opens the notice's page. Unknown, it hides: a privacy choice is never guessed away.
    const hidden = (await pushHidesDetailsOf(db, notice)) ?? true
    const message: PushMessage = {
      title: hidden ? HIDDEN_TITLE : cut(line.title, TITLE_MAX),
      body: hidden ? m.push_hidden_body() : cut(line.text, BODY_MAX),
      link: line.link,
      inboxId: notice.inboxId,
    }
    const payload = JSON.stringify(message)
    const vapidDetails = {
      subject: pushSubjectOf(congregation),
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
    }
    const sends = targets.map(async target => {
      const device = { ...target, congregationId: notice.congregationId }
      if (target.vapidKey !== keys.publicKey) return forget(db, device, 'other keys')
      if (!isPushEndpoint(target.endpoint)) return forget(db, device, 'not a push service')
      return pushTo(db, device, payload, vapidDetails)
    })
    const finished = await Promise.race([
      Promise.allSettled(sends).then(() => true),
      new Promise<false>(resolve => setTimeout(() => resolve(false), ALL_DEVICES_MS).unref?.()),
    ])
    if (!finished) logger.warn('Pushes still pending, not waited for', { ...context, devices: targets.length })
  } catch (error) {
    logger.error('Notice not pushed', { ...context, error })
  }
}

async function pushTo(
  db: TransactionClient,
  device: { id: number; congregationId: number; endpoint: string; p256dh: string; auth: string },
  payload: string,
  vapidDetails: { subject: string; publicKey: string; privateKey: string },
): Promise<void> {
  try {
    await sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, {
      vapidDetails,
      TTL: KEPT_SECONDS,
      urgency: 'normal',
      timeout: DEVICE_TIMEOUT_MS,
    })
  } catch (error) {
    if (error instanceof WebPushError && DEAD.has(error.statusCode)) {
      return forget(db, device, `push service answered ${error.statusCode}`)
    }
    logger.warn('Push not delivered to a device', {
      deviceId: device.id,
      congregationId: device.congregationId,
      statusCode: error instanceof WebPushError ? error.statusCode : undefined,
      answer: error instanceof WebPushError ? String(error.body ?? '').slice(0, 200) : undefined,
      error,
    })
    return
  }
  try {
    await db.pushDevice.updateMany({
      where: { id: device.id, congregationId: device.congregationId },
      data: { lastPushAt: new Date() },
    })
  } catch (error) {
    logger.warn('Pushed, but its date not kept', { deviceId: device.id, error })
  }
}

async function forget(
  db: TransactionClient,
  device: { id: number; congregationId: number },
  reason: string,
): Promise<void> {
  logger.info('Push device forgotten', { deviceId: device.id, congregationId: device.congregationId, reason })
  try {
    await forgetPushDevice(db, device)
  } catch (error) {
    logger.warn('Push device not forgotten', { deviceId: device.id, reason, error })
  }
}
