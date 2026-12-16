import { data } from 'react-router'
import { pushDeviceActionSchema } from '~/features/notifications/schemas/push-device.schema'
import {
  registerPushDevice,
  removePushDevice,
  removePushEndpoint,
} from '~/features/notifications/server/push-devices.server'
import { currentAccountContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { ValidationError } from '~/shared/errors/app-error.server'
import { createLogger } from '~/shared/infra/logger.server'

import type { Route } from './+types/devices'

const logger = createLogger('notification-push')

/**
 * The signed-in person's devices: this browser subscribed (again), turned off, or one of their devices removed. Each acts
 * on their own only.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const account = context.get(currentAccountContext)
  const parsed = pushDeviceActionSchema.safeParse(Object.fromEntries(await request.formData()))
  if (!parsed.success) return data({ ok: false }, { status: 400 })
  const reader = { congregationId: account.congregationId, userId: account.id }
  const intent = parsed.data
  try {
    await withScopeFromContext(context, db => {
      if (intent.intent === 'subscribe') {
        const { endpoint, p256dh, auth, vapidKey } = intent
        return registerPushDevice(db, reader, {
          endpoint,
          p256dh,
          auth,
          vapidKey,
          userAgent: request.headers.get('User-Agent'),
        })
      }
      if (intent.intent === 'unsubscribe') return removePushEndpoint(db, reader, intent.endpoint)
      return removePushDevice(db, reader, intent.id)
    })
  } catch (error) {
    if (error instanceof ValidationError) return data({ ok: false }, { status: 400 })
    logger.error('Device not saved', { userId: account.id, intent: intent.intent, error })
    return data({ ok: false }, { status: 500 })
  }
  return { ok: true }
}
