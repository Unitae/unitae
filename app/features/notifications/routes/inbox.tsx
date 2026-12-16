import { data } from 'react-router'
import type { InboxItemView } from '~/features/notifications/model/inbox.type'
import { inboxActionSchema } from '~/features/notifications/schemas/inbox.schema'
import { inboxOf } from '~/features/notifications/server/inbox.queries'
import { markAllInboxRead, markInboxRead } from '~/features/notifications/server/inbox.server'
import { congregationContext, currentAccountContext, withScopeFromContext } from '~/shared/auth/route-context.server'

import type { Route } from './+types/inbox'

/** The signed-in person's notices, for the bell's panel. Each reads only their own. */
export function loader({ context }: Route.LoaderArgs): Promise<{ items: InboxItemView[] }> {
  const account = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  return withScopeFromContext(context, async db => ({
    items: await inboxOf(
      db,
      { congregationId: account.congregationId, userId: account.id },
      { now: new Date(), timeZone: timezone },
    ),
  }))
}

/** Marks one of the person's notices read, or all of them; the layout then counts again for the bell. */
export async function action({ request, context }: Route.ActionArgs) {
  const parsed = inboxActionSchema.safeParse(Object.fromEntries(await request.formData()))
  if (!parsed.success) return data({ ok: false }, { status: 400 })
  const account = context.get(currentAccountContext)
  const reader = { congregationId: account.congregationId, userId: account.id }
  await withScopeFromContext(context, db =>
    parsed.data.intent === 'read' ? markInboxRead(db, reader, parsed.data.id) : markAllInboxRead(db, reader),
  )
  return { ok: true }
}
