import { redirect } from 'react-router'
import { maySeeSchedule } from '~/features/events/model/programme-access'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { buildStudentSlip, isStudentSlipPart } from '~/features/events/model/student-slip'
import { getEventProgramme } from '~/features/events/server/event-part-assignments.server'
import { listEventPartRooms } from '~/features/events/server/event-part-rooms.queries'
import {
  canChangeEvent,
  canFillSchedule,
  canFillSomeSchedule,
  canPublishEvent,
} from '~/features/events/server/schedule-rights.server'
import { StudentSlipDocument } from '~/features/events/ui/pdf/StudentSlipDocument'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  requirePermission,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { isDemoCongregation } from '~/shared/domain/demo-mode.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { renderPdfResponse, sanitizeFilename } from '~/shared/infra/pdf.server'
import { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'

import type { Route } from './+types/part-slip'

/**
 * The part a slip prints: the item, or (`?room=`, a part held in several rooms) that room's people and its box on the
 * form. Null for a room that is not the part's.
 */
async function slipPart<T extends { id: number }>(
  db: TransactionClient,
  request: Request,
  eventId: number,
  item: T,
  congregationId: number,
) {
  const roomId = Number(new URL(request.url).searchParams.get('room'))
  if (!Number.isInteger(roomId) || roomId <= 0) return item
  const { rooms } = await listEventPartRooms(db, eventId, congregationId)
  const room = Object.values(rooms)
    .flat()
    .find(line => line.itemId === item.id && line.roomId === roomId)
  if (room == null) return null
  return { ...item, assignee: room.assignee, assistant: room.assistant, track: room.room, trackOrder: room.order + 1 }
}

// The S-89 of one student part, downloaded from its row on the event page. Its guards are the page's own: the reader may
// view programmes and open the event, may see the programme and fill its parts (canFillSchedule); the programme is
// published and the part is a student's (isStudentSlipPart). A missing or closed event goes back to /programs, any other
// refusal to the event page. No document is rendered either way.
export async function loader({ request, params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  requirePermission(permissions, Permission.CanViewPrograms)

  const eventId = requireParamId(params.eventId, '/programs')
  const partId = requireParamId(params.partId, `/programs/events/${eventId}`)
  const backTo = `/programs/events/${eventId}`
  const congregation = context.get(congregationContext)

  // The guards and reads run in the scope; the slip is laid out and rendered after it closes.
  const scoped = await withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (role: Permission) => permissions.has(role)
    const event = await getEventProgramme(db, eventId, congregationId)
    if (!event) throw redirect('/programs')

    // One query at a time on the transaction's client.
    const canEdit = await canChangeEvent(db, can, currentUser.id, event, congregationId)
    const canPublish = await canPublishEvent(db, can, currentUser.id, event, congregationId)
    const canAssign = await canFillSchedule(db, can, currentUser.id, event, 'part', congregationId)
    // Opening takes filling some duties schedule (a meeting may hold several), as the event page.
    const canAssignService = await canFillSomeSchedule(db, can, currentUser.id, event, 'service', congregationId)
    const rights = { canEdit, canPublish, canAssign, canAssignService }

    const programme = event.schedules.find(schedule => schedule.kind === ScheduleKind.Programme)
    if (!programme || !maySeeSchedule(programme, rights) || !canAssign) throw redirect(backTo)

    const item = event.eventParts.find(each => each.id === partId)
    if (!item || !isStudentSlipPart(item, event)) throw redirect(backTo)
    // A room of a part held in several: that room's people, and its box on the form.
    const part = await slipPart(db, request, eventId, item, congregationId)
    if (part == null) throw redirect(backTo)

    return { event, part }
  })

  const slip = buildStudentSlip({
    event: scoped.event,
    part: scoped.part,
    parts: scoped.event.eventParts,
    timezone: congregation.timezone,
    locale: getLocale(),
  })
  const who = slip.name ? `-${sanitizeFilename(slip.name)}` : ''
  const filename = `${m.slip_pdf_filename()}${who}.pdf`

  return renderPdfResponse(<StudentSlipDocument slip={slip} />, filename, {
    demo: isDemoCongregation(congregation),
  })
}
