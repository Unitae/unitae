import { parseWithZod } from '@conform-to/zod/v4'
import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { assignServiceSchema } from '~/features/events/schemas/assign-service.schema'
import { assignServicePart } from '~/features/events/server/event-part-assignments.server'
import { resolveEventItem, scheduleOfItems } from '~/features/events/server/events-auth.server'
import {
  buildAssignmentContext,
  dispatchAssignmentDiffs,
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
import { inSavepoint } from '~/shared/infra/savepoint.server'
import type { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/assign-service'

// The assignment form lives in the sheet on the event page; this route
// exists for its action. A bookmark or a hard refresh still lands here, so
// send the visitor to the programme rather than render a blank page.
export function loader({ params }: Route.LoaderArgs) {
  const eventId = requireParamId(params.eventId, '/programs')
  throw redirect(`/programs/events/${eventId}`)
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const session = await getSession(request.headers.get('Cookie'))

  const eventId = requireParamId(params.eventId, '/programs')
  const submission = parseWithZod(await request.formData(), { schema: assignServiceSchema })
  if (submission.status !== 'success') {
    return data(submission.reply(), { status: 400 })
  }

  const { itemId: postedItemId, assignmentId: legacyAssignmentId, assigneeId } = submission.value

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (role: Permission) => permissions.has(role)
    const event = await findProgrammeEvent(db, eventId, congregationId)
    if (!event) throw redirect('/programs')

    // The item's id, or the old row's from a form the previous image rendered (plan T12), of this kind on this event.
    const assignmentId = await resolveEventItem(
      db,
      { itemId: postedItemId ?? null, legacyId: legacyAssignmentId ?? null },
      'service',
      eventId,
      congregationId,
    )
    if (assignmentId == null) throw redirect('/programs')
    // « Attribuer », « Gérer », or the responsible of this service's schedule (plan §10, D7): a meeting may hold several.
    const scheduleId = await scheduleOfItems(db, [assignmentId], congregationId)
    if (!(await canFillSchedule(db, can, currentUser.id, event, 'service', congregationId, scheduleId))) {
      throw redirect('/programs')
    }

    const assignmentBefore = await db.item.findFirst({
      where: { id: assignmentId, congregationId },
      select: { name: true },
    })

    const result = await assignServicePart(db, assignmentId, assigneeId, congregationId)

    if ('error' in result) {
      session.flash('error', result.error)
      logger.warn(`Service role assignment conflict. User ID: ${currentUser.id}. Event: ${eventId}.`)
      return data({ ok: false }, { headers: { 'Set-Cookie': await commitSession(session) } })
    }

    session.flash('success', m.programs_assign_service_success())
    logger.info(`Assigned service role. User ID: ${currentUser.id}. Event: ${eventId}.`)

    const cong = context.get(congregationContext)
    // Best-effort, in a savepoint: a notice that fails never undoes the assignment.
    await inSavepoint(db, () =>
      dispatchAssignmentDiffs(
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
        servicePartAssignmentDiffs({ previousAssigneeId: result.previousAssigneeId }, { assigneeId }),
      ),
    ).catch(err =>
      logger.error('Failed to dispatch programme-assignment notifications', {
        err,
        eventId,
        assignmentId,
        congregationId,
      }),
    )

    return data({ ok: true }, { headers: { 'Set-Cookie': await commitSession(session) } })
  })
}
