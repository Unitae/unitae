import { redirect } from 'react-router'
import { eventViewerOf, preparesProgrammes, seesEvent } from '~/features/events/server/event-visibility.server'
import { permissionsContext, type RouteContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { requireParamId } from '~/shared/utils/params.server'

/**
 * The gate of every address under an event's, as route middleware (see layoutGate): a reader it is not for (D35) is sent
 * away as from one that does not exist, before any loader or action says otherwise. What they may do there stays each
 * route's own check.
 */
export async function eventGate({
  context,
  params,
}: {
  context: RouteContext
  params: { eventId?: string }
}): Promise<void> {
  const eventId = requireParamId(params.eventId, '/programs')
  const permissions = context.get(permissionsContext)
  // They see every event: nothing to read.
  if (preparesProgrammes(permission => permissions.has(permission))) return
  const seen = await withScopeFromContext(context, async (db, congregationId) =>
    seesEvent(db, await eventViewerOf(context, db), eventId, congregationId),
  )
  if (!seen) throw redirect('/programs')
}
