import { redirect } from 'react-router'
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
import { requireParamId } from '~/shared/utils/params.server'

import { renderSlipsPdf } from '../_slips-pdf.server'
import type { Route } from './+types/slips'

// Every S-89 slip of one meeting in one PDF, from its page. With none to print (withdrawn since, not the reader's to
// fill), back to the page, as the slip of one part.
export async function loader({ params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  requirePermission(permissions, Permission.CanViewPrograms)
  const { id: userId, congregationId } = context.get(currentAccountContext)
  const eventId = requireParamId(params.eventId, '/programs')

  const meetings = await withScopeFromContext(context, async db =>
    listStudentSlips(db, {
      can: permission => permissions.has(permission),
      userId,
      congregationId,
      viewer: await eventViewerOf(context, db),
      eventIds: [eventId],
    }),
  )
  if (meetings === 'too-many' || meetings.length === 0) throw redirect(`/programs/events/${eventId}`)
  return await renderSlipsPdf(meetings, context.get(congregationContext))
}
