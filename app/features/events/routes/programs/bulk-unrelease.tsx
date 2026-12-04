import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { announcedOf, bulkEventIdsSchema } from '~/features/events/schemas/bulk-event-ids.schema'
import { bulkUnreleaseEvents } from '~/features/events/server/event-status-bulk.server'
import { eventViewerOf, seenEventIds } from '~/features/events/server/event-visibility.server'
import { mayPublishInBulk } from '~/features/events/server/schedule-rights.server'
import * as m from '~/i18n/paraglide/messages'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import logger from '~/shared/infra/logger.server'
import type { Permission } from '~/shared/types/permission'
import { joinMessages } from '~/shared/utils/join-messages'

import type { Route } from './+types/bulk-unrelease'

export function loader(_args: Route.LoaderArgs) {
  throw redirect('/programs')
}

export async function action({ request, context }: Route.ActionArgs) {
  const session = await getSession(request.headers.get('Cookie'))
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  const payload = bulkEventIdsSchema.safeParse(await request.json())
  if (!payload.success) {
    logger.warn(
      `Bulk unrelease rejected — invalid payload. User: ${currentUser.id}. Issues: ${payload.error.issues.map(i => i.message).join('; ')}`,
    )
    return { ok: false, error: 'invalid_payload' as const }
  }
  const { ids } = payload.data

  // Phase 1: the gate, in a small scoped tx (see bulk-release.tsx).
  const { congregationId } = currentUser
  const can = (p: Permission) => permissions.has(p)
  const seen = await withScopeFromContext(context, async db => {
    // « Publier » publishes any event; otherwise a schedule template's responsible publishes the schedules of their
    // template (each event filtered below).
    const mayPublishAny = await mayPublishInBulk(db, can, currentUser.id, congregationId)
    if (!mayPublishAny) throw redirect('/programs')
    // One that is not for them (D35) is, to them, not found.
    return seenEventIds(db, await eventViewerOf(context, db), ids, congregationId)
  })

  // Phase 2: per-event scoped unrelease. See bulk-release.tsx for the
  // partial-progress rationale.
  const { unreleased, refused, notFound, failed, heldSchedules, withdrawnSchedules, wholeEvents } =
    await bulkUnreleaseEvents(seen, can, currentUser.id, congregationId, announcedOf(payload.data.announced))
  const missing = notFound.length + ids.length - seen.length
  logger.info(
    `Bulk unreleased ${unreleased.length} events; ${refused.length} refused; ${missing} not found; ${failed.length} failed; ${heldSchedules} schedules left to others.`,
  )

  // None of the selection was the person's: say so, otherwise the click looks like it worked.
  if (ids.length > 0 && refused.length === ids.length) {
    session.flash('error', m.programs_bulk_not_permitted())
    return data({ ok: false }, { headers: { 'Set-Cookie': await commitSession(session) } })
  }

  // See bulk-release.tsx for the flash-aggregation rationale.
  const successMessage = withdrawnMessage(withdrawnSchedules, wholeEvents, unreleased.length)
  if (successMessage) session.flash('success', successMessage)
  const errorMessage = joinMessages([
    failed.length > 0 && m.programs_unrelease_failed_bulk({ count: failed.length }),
    missing > 0 && m.programs_bulk_not_found({ count: missing }),
    refused.length > 0 && m.programs_bulk_skipped({ count: refused.length }),
    heldSchedules > 0 && m.programs_schedules_withdraw_skipped({ count: heldSchedules }),
  ])
  if (errorMessage) session.flash('error', errorMessage)
  return data(
    { ok: true, unreleased: unreleased.length, notFound: missing, failed: failed.length },
    { headers: { 'Set-Cookie': await commitSession(session) } },
  )
}

/** What it withdrew: schedules, and events holding none withdrawn as a whole (D46); events with nothing new, as before. */
function withdrawnMessage(schedules: number, wholeEvents: number, unreleased: number): string | null {
  return (
    joinMessages([
      schedules > 0 && m.programs_bulk_schedules_withdrawn({ count: schedules }),
      wholeEvents > 0 && m.programs_unrelease_success_bulk({ count: wholeEvents }),
    ]) ?? (unreleased > 0 ? m.programs_unrelease_success_bulk({ count: unreleased }) : null)
  )
}
