import { data } from 'react-router'
import { pushDeviceActionSchema } from '~/features/notifications/schemas/push-device.schema'
import {
  registerPushDevice,
  removePushDevice,
  removePushEndpoint,
} from '~/features/notifications/server/push-devices.server'
import { pushKeys } from '~/features/notifications/server/push-keys.server'
import { currentAccountContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { ValidationError } from '~/shared/errors/app-error.server'
import { createLogger } from '~/shared/infra/logger.server'

import type { Route } from './+types/devices'

const logger = createLogger('notification-push')

/** The host of an endpoint, to say which push service was refused without logging the address itself. */
function hostOf(endpoint: unknown): string | undefined {
  try {
    return typeof endpoint === 'string' ? new URL(endpoint).hostname : undefined
  } catch {
    return undefined
  }
}

/**
 * The signed-in person's devices: this browser subscribed (again), turned off, or one of their devices removed. Each acts
 * on their own only. A refusal says why (`message`), for the page to show; an address of a push service not known yet is
 * logged with its host, for it to be added.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const account = context.get(currentAccountContext)
  const fields = Object.fromEntries(await request.formData())
  const parsed = pushDeviceActionSchema.safeParse(fields)
  if (!parsed.success) {
    logger.warn('Device request refused', { userId: account.id, intent: fields.intent, issues: parsed.error.issues })
    return data({ ok: false }, { status: 400 })
  }
  const reader = { congregationId: account.congregationId, userId: account.id }
  const intent = parsed.data
  try {
    if (intent.intent === 'subscribe') {
      const { publicKey } = await pushKeys()
      const { endpoint, p256dh, auth, vapidKey } = intent
      const userAgent = request.headers.get('User-Agent')
      await withScopeFromContext(context, db =>
        registerPushDevice(db, reader, { endpoint, p256dh, auth, vapidKey, userAgent }, publicKey),
      )
    } else {
      await withScopeFromContext(context, db =>
        intent.intent === 'unsubscribe'
          ? removePushEndpoint(db, reader, intent.endpoint)
          : removePushDevice(db, reader, intent.id),
      )
    }
  } catch (error) {
    if (error instanceof ValidationError) {
      logger.warn('Device refused', { userId: account.id, field: error.field, host: hostOf(fields.endpoint) })
      return data({ ok: false, message: error.message }, { status: 400 })
    }
    logger.error('Device not saved', { userId: account.id, intent: intent.intent, error })
    return data({ ok: false }, { status: 500 })
  }
  return { ok: true }
}
