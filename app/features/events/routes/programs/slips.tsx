import { slipEventIdsSchema } from '~/features/events/schemas/slip-event-ids.schema'
import { eventViewerOf } from '~/features/events/server/event-visibility.server'
import { listStudentSlips } from '~/features/events/server/student-slips.server'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  requirePermission,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'

import { renderSlipsPdf } from './_slips-pdf.server'
import type { Route } from './+types/slips'

/**
 * The S-89 slips of the events ticked in the list (`?events=12,15`), in one PDF. The list fetches it, so a selection
 * with nothing to print answers with a reason it can show: 404 none, 422 too many meetings.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanViewPrograms)
  const { id: userId, congregationId } = context.get(currentAccountContext)

  const eventIds = slipEventIdsSchema.safeParse(new URL(request.url).searchParams.get('events') ?? '')
  if (!eventIds.success) return Response.json({ error: 'invalid' }, { status: 400 })

  // Read in the scope; laid out and rendered after it closes.
  const meetings = await withScopeFromContext(
    context,
    async db =>
      listStudentSlips(db, {
        can: permission => permissions.has(permission),
        userId,
        congregationId,
        viewer: await eventViewerOf(context, db),
        eventIds: eventIds.data,
      }),
    // A year of meetings, one after the other: more than a transaction's usual five seconds may hold.
    { timeout: 30_000 },
  )
  if (meetings === 'too-many') return Response.json({ error: 'too-many' }, { status: 422 })
  if (meetings.length === 0) return Response.json({ error: 'none' }, { status: 404 })
  return await renderSlipsPdf(meetings, context.get(congregationContext))
}
