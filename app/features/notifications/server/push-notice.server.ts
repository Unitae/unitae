import { sendNotification, WebPushError } from 'web-push'
import { isPushEndpoint } from '~/features/notifications/model/push-endpoint'
import type { CongregationInfo } from '~/shared/domain/congregation.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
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

/** A push service keeps an undelivered message one day: a notice older than that is news no longer. */
const KEPT_SECONDS = 86_400
/** How long a push service may take to answer, so one slow device never holds the queue. */
const TIMEOUT_MS = 10_000
/** Push services refuse payloads past about 4 KB: the words are cut well before. */
const TITLE_MAX = 200
const BODY_MAX = 1000

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** Who signs the pushes: the congregation's address when it is https, else the project's. */
function subjectOf(congregation: Pick<CongregationInfo, 'baseUrl'>): string {
  const configured = process.env.UNITAE_PUSH_SUBJECT
  if (configured) return configured
  return congregation.baseUrl.startsWith('https://') ? congregation.baseUrl : 'https://github.com/Unitae/unitae'
}

/**
 * Pushes a notice the bell just got to each of its reader's devices, in the current language, with the bell's words.
 * Never fails the delivery: a device whose push service says it is gone (404, 410), or that subscribed with other keys,
 * is forgotten; any other failure is logged and the device kept.
 */
export async function pushNotice(
  db: TransactionClient,
  notice: { congregationId: number; userId: number; type: string; payloads: unknown[]; inboxId: number },
  congregation: Pick<CongregationInfo, 'baseUrl'>,
): Promise<void> {
  try {
    const targets = await pushTargetsOf(db, { congregationId: notice.congregationId, userId: notice.userId })
    if (targets.length === 0) return
    const line = renderInboxLine(notice.type, notice.payloads)
    if (line == null) return
    const keys = await pushKeys(db)
    const message: PushMessage = {
      title: cut(line.title, TITLE_MAX),
      body: cut(line.text, BODY_MAX),
      link: line.link,
      inboxId: notice.inboxId,
    }
    const vapidDetails = { subject: subjectOf(congregation), publicKey: keys.publicKey, privateKey: keys.privateKey }
    for (const target of targets) {
      if (target.vapidKey !== keys.publicKey || !isPushEndpoint(target.endpoint)) {
        await forgetPushDevice(db, { id: target.id, congregationId: notice.congregationId })
        continue
      }
      await pushTo(db, { ...target, congregationId: notice.congregationId }, JSON.stringify(message), vapidDetails)
    }
  } catch (error) {
    logger.error('Notice not pushed', { type: notice.type, userId: notice.userId, error })
  }
}

async function pushTo(
  db: TransactionClient,
  target: { id: number; congregationId: number; endpoint: string; p256dh: string; auth: string },
  payload: string,
  vapidDetails: { subject: string; publicKey: string; privateKey: string },
): Promise<void> {
  try {
    await sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, payload, {
      vapidDetails,
      TTL: KEPT_SECONDS,
      urgency: 'normal',
      timeout: TIMEOUT_MS,
    })
    await db.pushDevice.updateMany({
      where: { id: target.id, congregationId: target.congregationId },
      data: { lastPushAt: new Date() },
    })
  } catch (error) {
    if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) {
      await forgetPushDevice(db, target)
      return
    }
    logger.warn('Push not delivered to a device', { deviceId: target.id, error })
  }
}
