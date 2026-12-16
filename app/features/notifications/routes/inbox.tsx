import { data } from 'react-router'
import type { InboxItemView } from '~/features/notifications/model/inbox.type'
import { inboxActionSchema } from '~/features/notifications/schemas/inbox.schema'
import { inboxOf } from '~/features/notifications/server/inbox.queries'
import { markAllInboxRead, markInboxRead } from '~/features/notifications/server/inbox.server'
import { hasApplePushDevice } from '~/features/notifications/server/push-devices.queries'
import { pushKeys } from '~/features/notifications/server/push-keys.server'
import { congregationContext, currentAccountContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { isDemoCongregation } from '~/shared/domain/demo-mode.server'
import { createLogger } from '~/shared/infra/logger.server'

import type { Route } from './+types/inbox'

const logger = createLogger('notification-inbox')

// The bell's panel calls these from every page: a failure answers here, for the panel to say, rather than replacing the
// page the reader is on with the error screen.

/**
 * The signed-in person's notices, for the bell's panel; `items: null` when they could not be read. With the instance's
 * public key, for the panel to offer push on this device (null: not offered).
 */
export async function loader({ context }: Route.LoaderArgs): Promise<{
  items: InboxItemView[] | null
  publicKey: string | null
  /** Whether the account already pushes to an Apple device: the bell then never offers the home-screen steps. */
  hasDevice: boolean
}> {
  const account = context.get(currentAccountContext)
  const congregation = context.get(congregationContext)
  const { timezone } = congregation
  try {
    const listed = await withScopeFromContext(context, async db => ({
      items: await inboxOf(
        db,
        { congregationId: account.congregationId, userId: account.id },
        { now: new Date(), timeZone: timezone },
      ),
      // Not offered in a visitor's demo copy, which pushes nothing; nor when the keys cannot be had (said by pushKeys).
      publicKey: isDemoCongregation(congregation)
        ? null
        : await pushKeys()
            .then(keys => keys.publicKey)
            .catch(() => null),
    }))
    // Read apart: an unread answer only leaves the iPhone steps out of the bell, never the list.
    const hasDevice = await withScopeFromContext(context, db =>
      hasApplePushDevice(db, { congregationId: account.congregationId, userId: account.id }),
    ).catch(() => true)
    return { ...listed, hasDevice }
  } catch (error) {
    logger.error('Inbox could not be listed', { userId: account.id, error })
    return { items: null, publicKey: null, hasDevice: false }
  }
}

/** Marks one of the person's notices read, or all of them; the layout then counts again for the bell. */
export async function action({ request, context }: Route.ActionArgs) {
  const account = context.get(currentAccountContext)
  const parsed = inboxActionSchema.safeParse(Object.fromEntries(await request.formData()))
  if (!parsed.success) {
    logger.warn('Inbox request refused', { userId: account.id, issues: parsed.error.issues })
    return data({ ok: false }, { status: 400 })
  }
  const reader = { congregationId: account.congregationId, userId: account.id }
  try {
    await withScopeFromContext(context, db =>
      parsed.data.intent === 'read' ? markInboxRead(db, reader, parsed.data.id) : markAllInboxRead(db, reader),
    )
  } catch (error) {
    logger.error('Inbox notices could not be marked read', { userId: account.id, intent: parsed.data.intent, error })
    return data({ ok: false }, { status: 500 })
  }
  return { ok: true }
}
