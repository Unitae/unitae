import { redirect } from 'react-router'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { reorderPartAssignments } from '~/features/events/server/event-parts.server'
import { findProgrammeEvent } from '~/features/events/server/programme-event.queries'
import { canFillSchedule } from '~/features/events/server/schedule-rights.server'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import type { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'

import { mayReorder } from './_reorder-rights.server'
import type { Route } from './+types/reorder-parts'

export function loader({ params }: Route.LoaderArgs) {
  const eventId = requireParamId(params.eventId, '/programs')
  throw redirect(`/programs/events/${eventId}`)
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const eventId = requireParamId(params.eventId, '/programs')

  // Item ids, under a name of their own (plan T12): a page the previous image rendered posts the old rows' ids as
  // `orderedIds`, refused here rather than read as items.
  const { itemIds: orderedIds } = (await request.json()) as { itemIds: number[] }
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return { ok: false }
  }

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (role: Permission) => permissions.has(role)
    const event = await findProgrammeEvent(db, eventId, congregationId)
    if (!event) throw redirect('/programs')

    // Filling the programme, and changing its structure (« Gérer » or its template's responsible, D38, user
    // 2026-11-30): « Attribuer » alone never reorders it.
    const asked = { userId: currentUser.id, congregationId }
    const allowed =
      (await canFillSchedule(db, can, currentUser.id, event, 'part', congregationId)) &&
      (await mayReorder(db, can, asked, eventId, ScheduleKind.Programme))
    if (!allowed) throw redirect('/programs')

    const done = await reorderPartAssignments(db, congregationId, eventId, orderedIds)
    return { ok: done }
  })
}
