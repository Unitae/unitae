import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { unassignPart, unassignServicePart } from '~/features/events/server/event-part-assignments.server'
import { noticeOf } from '~/features/events/server/event-part-rooms.queries'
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
import type { TransactionClient } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'
import { inSavepoint } from '~/shared/infra/savepoint.server'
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
      didRemove = await unassignPartAndTell(db, url, {
        event,
        assignmentId,
        congregationId,
        actorId: currentUser.id,
        locale: cong.locale,
        timezone: cong.timezone,
      })
    } else if (type === 'service') {
      const assignmentBefore = await db.item.findFirst({
        where: { id: assignmentId, congregationId },
        select: { name: true },
      })
      const result = await unassignServicePart(db, assignmentId, congregationId)
      logger.info(`Unassigned service role. User ID: ${currentUser.id}. Assignment: ${assignmentId}.`)

      if (result) {
        didRemove = true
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
            servicePartAssignmentDiffs({ previousAssigneeId: result.previousAssigneeId }, { assigneeId: null }),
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

/** The room a link frees (parallel rooms); none, the part's only or main room. */
function roomFreed(url: URL): number | null {
  const room = Number(url.searchParams.get('room'))
  return Number.isInteger(room) && room > 0 ? room : null
}

/** Frees a part's room and tells who held it (best-effort, as assign-part.tsx): whether there was anything to free. */
async function unassignPartAndTell(
  db: TransactionClient,
  url: URL,
  args: {
    event: Parameters<typeof buildAssignmentContext>[0]['event']
    assignmentId: number
    congregationId: number
    actorId: number
    locale: string
    timezone: string
  },
): Promise<boolean> {
  const { event, assignmentId, congregationId, actorId, locale, timezone } = args
  const roomId = roomFreed(url)
  // In that room when the part is held in several (« Lecture — Salle B »).
  const { name: assignmentName, room } = (await noticeOf(db, assignmentId, roomId, congregationId)) ?? {}
  const result = await unassignPart(db, assignmentId, congregationId, roomId)
  logger.info(`Unassigned part. User ID: ${actorId}. Assignment: ${assignmentId}.`)
  if (!result) return false
  const context = buildAssignmentContext({
    event,
    assignmentName,
    room,
    entityType: 'Item',
    entityId: assignmentId,
    congregationId,
    actorId,
    locale,
    timezone,
  })
  const diffs = partAssignmentDiffs(
    { previousAssigneeId: result.previousAssigneeId, previousAssistantId: result.previousAssistantId },
    { assigneeId: null, assistantId: null },
  )
  await inSavepoint(db, () => dispatchAssignmentDiffs(db, context, diffs)).catch(err =>
    logger.error('Failed to dispatch programme-assignment notifications', {
      err,
      eventId: event.id,
      assignmentId,
      congregationId,
    }),
  )
  return true
}
