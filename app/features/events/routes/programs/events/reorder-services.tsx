import { redirect } from 'react-router'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { scheduleOfItems } from '~/features/events/server/events-auth.server'
import { findProgrammeEvent } from '~/features/events/server/programme-event.queries'
import { reorderServiceAssignments } from '~/features/events/server/reorder-services.server'
import { canFillSchedule } from '~/features/events/server/schedule-rights.server'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import type { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'

import { mayReorder } from './_reorder-rights.server'
import type { Route } from './+types/reorder-services'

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

    // Filling the schedule these services are in, and changing its structure (« Gérer » or its template's responsible,
    // D38, user 2026-11-30): « Attribuer » alone never reorders it. Of every duties schedule when they are not all in one.
    const scheduleId = await scheduleOfItems(db, orderedIds, congregationId)
    const asked = { userId: currentUser.id, congregationId }
    const allowed =
      (await canFillSchedule(db, can, currentUser.id, event, 'service', congregationId, scheduleId)) &&
      (await mayReorder(db, can, asked, eventId, ScheduleKind.Duty, scheduleId))
    if (!allowed) throw redirect('/programs')

    // One schedule's services move alone (its section on the page); a list across schedules must be the whole meeting.
    const done = await reorderServiceAssignments(db, congregationId, eventId, orderedIds, scheduleId)
    return { ok: done }
  })
}
