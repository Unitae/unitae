import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { announcedOf, bulkEventIdsSchema } from '~/features/events/schemas/bulk-event-ids.schema'
import { bulkReleaseEvents } from '~/features/events/server/event-status-bulk.server'
import { eventViewerOf, seenEventIds } from '~/features/events/server/event-visibility.server'
import { mayPublishInBulk } from '~/features/events/server/schedule-rights.server'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import logger from '~/shared/infra/logger.server'
import type { Permission } from '~/shared/types/permission'
import { joinMessages } from '~/shared/utils/join-messages'

import type { Route } from './+types/bulk-release'

export function loader(_args: Route.LoaderArgs) {
  throw redirect('/programs')
}

export async function action({ request, context }: Route.ActionArgs) {
  const session = await getSession(request.headers.get('Cookie'))
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const cong = context.get(congregationContext)

  const payload = bulkEventIdsSchema.safeParse(await request.json())
  if (!payload.success) {
    logger.warn(
      `Bulk release rejected — invalid payload. User: ${currentUser.id}. Issues: ${payload.error.issues.map(i => i.message).join('; ')}`,
    )
    return { ok: false, error: 'invalid_payload' as const }
  }
  const { ids } = payload.data

  // Phase 1: the gate, in a small scoped tx. Which of each event's schedules the person may publish is decided per
  // event in Phase 2 (publishEvent), which says what it refused.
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

  // Phase 2: per-event scoped release. Each event opens its own withScope
  // inside bulkReleaseEvents so a slow/failing event only rolls back itself,
  // and partial progress is preserved on batch failure.
  const {
    released,
    blocked,
    awaiting,
    refused,
    notFound,
    failed,
    heldSchedules,
    conflictedSchedules,
    emptySchedules,
    publishedSchedules,
    wholeEvents,
  } = await bulkReleaseEvents(
    seen,
    can,
    currentUser.id,
    congregationId,
    { locale: cong.locale, timezone: cong.timezone },
    announcedOf(payload.data.announced),
  )
  const missing = notFound.length + ids.length - seen.length
  logger.info(
    `Bulk released ${released.length} events; ${blocked.length} blocked; ${awaiting.length} awaiting a programme; ${refused.length} refused; ${missing} not found; ${failed.length} failed; ${heldSchedules} schedules left to others; ${emptySchedules} empty.`,
  )

  // None of the selection was the person's: say so, otherwise the click looks like it worked.
  if (ids.length > 0 && refused.length === ids.length) {
    session.flash('error', m.programs_bulk_not_permitted())
    return data({ ok: false }, { headers: { 'Set-Cookie': await commitSession(session) } })
  }

  // session.flash stores one string per key, so multiple flash('error', ...)
  // calls silently overwrite each other. Aggregate the buckets into a single
  // toast per severity to preserve every non-empty message.
  const successMessage = publishedMessage(publishedSchedules, wholeEvents, released.length)
  if (successMessage) session.flash('success', successMessage)
  // After the list's confirmation, the drafts left to others go unsaid: they may be ones the reader cannot see (D45),
  // and the dialog named those they see.
  const held = payload.data.announced == null ? heldSchedules : 0
  const errorMessage = joinMessages([
    blocked.length > 0 && m.programs_release_blocked_bulk({ count: blocked.length }),
    awaiting.length > 0 && m.programs_release_awaiting_bulk({ count: awaiting.length }),
    failed.length > 0 && m.programs_release_failed_bulk({ count: failed.length }),
    missing > 0 && m.programs_bulk_not_found({ count: missing }),
    refused.length > 0 && m.programs_bulk_skipped({ count: refused.length }),
    held > 0 && m.programs_schedules_skipped({ count: held }),
    conflictedSchedules > 0 && m.programs_schedules_conflicted({ count: conflictedSchedules }),
    emptySchedules > 0 && m.programs_schedules_empty({ count: emptySchedules }),
  ])
  if (errorMessage) session.flash('error', errorMessage)
  return data(
    { ok: true, released: released.length, blocked, notFound: missing, failed: failed.length },
    { headers: { 'Set-Cookie': await commitSession(session) } },
  )
}

/** What it published: schedules, and events holding none published as a whole (D46); events with nothing new, as before. */
function publishedMessage(schedules: number, wholeEvents: number, released: number): string | null {
  return (
    joinMessages([
      schedules > 0 && m.programs_bulk_schedules_published({ count: schedules }),
      wholeEvents > 0 && m.programs_release_success_bulk({ count: wholeEvents }),
    ]) ?? (released > 0 ? m.programs_release_success_bulk({ count: released }) : null)
  )
}
