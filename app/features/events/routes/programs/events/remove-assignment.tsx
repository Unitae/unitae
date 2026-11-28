import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { unassignPart, unassignServicePart } from '~/features/events/server/event-part-assignments.server'
import { noticeNameOf } from '~/features/events/server/event-part-rooms.queries'
import { resolveEventItem, scheduleOfItems } from '~/features/events/server/events-auth.server'
import {
  buildAssignmentContext,
  dispatchAssignmentDiffs,
  partAssignmentDiffs,
  servicePartAssignmentDiffs,
} from '~/features/events/server/notify-assignment.server'
import { findProgrammeEvent } from '~/features/events/server/programme-event.queries'
import { canFillSchedule } from '~/features/events/server/schedule-rights.server'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import logger from '~/shared/infra/logger.server'
import type { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'

import type { Route } from './+types/remove-assignment'

export function loader({ params }: Route.LoaderArgs) {
  throw redirect(`/programs/events/${params.eventId}`)
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const session = await getSession(request.headers.get('Cookie'))

  const eventId = requireParamId(params.eventId, '/programs')
  const url = new URL(request.url)
  const type = url.searchParams.get('type')
  // What is being unassigned decides whose right is checked: the duties' responsible can clear a sono slot without
  // being able to drop the public talk speaker.
  const kind = type === 'service' ? 'service' : 'part'

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (role: Permission) => permissions.has(role)
    const event = await findProgrammeEvent(db, eventId, congregationId)
    if (!event) throw redirect('/programs')

    // The item's id under `item` (plan T12); `id` is the old row's, from a page the previous image rendered.
    const assignmentId = await resolveEventItem(
      db,
      { itemId: url.searchParams.get('item'), legacyId: url.searchParams.get('id') },
      kind,
      eventId,
      congregationId,
    )
    if (assignmentId == null) throw redirect('/programs')
    // « Attribuer », « Gérer », or the responsible of this item's schedule (plan §10, D7): a meeting may hold several.
    const scheduleId = await scheduleOfItems(db, [assignmentId], congregationId)
    if (!(await canFillSchedule(db, can, currentUser.id, event, kind, congregationId, scheduleId))) {
      throw redirect('/programs')
    }

    const cong = context.get(congregationContext)
    // `didRemove` gates the success flash so a stale double-submit that finds
    // nothing to remove reports honestly instead of pretending it worked.
    let didRemove = false

    if (type === 'part') {
      // The room being freed (parallel rooms); none, the part's only or main room.
      const room = Number(url.searchParams.get('room'))
      const roomId = Number.isInteger(room) && room > 0 ? room : null
      // In that room when the part is held in several (« Lecture — Salle B »), read before it is freed.
      const assignmentName = await noticeNameOf(db, assignmentId, roomId, congregationId)
      const result = await unassignPart(db, assignmentId, congregationId, roomId)
      logger.info(`Unassigned part. User ID: ${currentUser.id}. Assignment: ${assignmentId}.`)

      if (result) {
        didRemove = true
        // Best-effort notifications — see assign-part.tsx for rationale.
        await dispatchAssignmentDiffs(
          db,
          buildAssignmentContext({
            event,
            assignmentName,
            entityType: 'Item',
            entityId: assignmentId,
            congregationId,
            actorId: currentUser.id,
            locale: cong.locale,
            timezone: cong.timezone,
          }),
          partAssignmentDiffs(
            { previousAssigneeId: result.previousAssigneeId, previousAssistantId: result.previousAssistantId },
            { assigneeId: null, assistantId: null },
          ),
        ).catch(err =>
          logger.error('Failed to dispatch programme-assignment notifications', {
            err,
            eventId,
            assignmentId,
            congregationId,
          }),
        )
      }
    } else if (type === 'service') {
      const assignmentBefore = await db.item.findFirst({
        where: { id: assignmentId, congregationId },
        select: { name: true },
      })
      const result = await unassignServicePart(db, assignmentId, congregationId)
      logger.info(`Unassigned service role. User ID: ${currentUser.id}. Assignment: ${assignmentId}.`)

      if (result) {
        didRemove = true
        await dispatchAssignmentDiffs(
          db,
          buildAssignmentContext({
            event,
            assignmentName: assignmentBefore?.name,
            entityType: 'Item',
            entityId: assignmentId,
            congregationId,
            actorId: currentUser.id,
            locale: cong.locale,
            timezone: cong.timezone,
          }),
          servicePartAssignmentDiffs({ previousAssigneeId: result.previousAssigneeId }, { assigneeId: null }),
        ).catch(err =>
          logger.error('Failed to dispatch programme-assignment notifications', {
            err,
            eventId,
            assignmentId,
            congregationId,
          }),
        )
      }
    }

    if (didRemove) {
      session.flash('success', m.programs_remove_assignment_success())
    }

    return data({ ok: didRemove }, { headers: { 'Set-Cookie': await commitSession(session) } })
  })
}

export default function RemoveAssignment() {
  return null
}
