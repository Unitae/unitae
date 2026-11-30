import { data, redirect } from 'react-router'
import { z } from 'zod'
import { commitSession, getSession } from '~/features/authentication/index.server'
import {
  type MeetingRoomRef,
  removeMeetingRoom,
  renameMeetingRoom,
} from '~/features/events/server/meeting-rooms.server'
import { notifyFreedRooms } from '~/features/events/server/notify-assignment.server'
import { findProgrammeEvent } from '~/features/events/server/programme-event.queries'
import { canChangeSchedule } from '~/features/events/server/schedule-changes.server'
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
import type { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/schedule-rooms'

export function loader(_args: Route.LoaderArgs) {
  throw redirect('/programs')
}

const roomFormSchema = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('rename-room'), roomId: z.coerce.number().int().positive(), name: z.string().max(80) }),
  z.object({ intent: z.literal('remove-room'), roomId: z.coerce.number().int().positive() }),
])

/**
 * « Salles de cette réunion » (design « TourA-Salles-Planning »): renames a room of this programme for this meeting
 * only, or takes it out of the meeting, telling who held it on a published programme. Whoever may change the
 * programme's structure (« Gérer » or its template's responsible) and fill it; never the event's right (D54).
 */
export async function action({ request, params, context }: Route.ActionArgs) {
  const session = await getSession(request.headers.get('Cookie'))
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const eventId = requireParamId(params.eventId, '/programs')
  const scheduleId = requireParamId(params.scheduleId, '/programs')
  const parsed = roomFormSchema.safeParse(Object.fromEntries(await request.formData()))
  if (!parsed.success) return data({ ok: false as const, error: m.programs_rooms_name_taken() }, { status: 400 })

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (p: Permission) => permissions.has(p)
    const event = await findProgrammeEvent(db, eventId, congregationId)
    // As « Modifier le planning »: changing this programme (« Gérer » or its template's responsible, never the event's
    // right, D54) and filling it; assigning parts alone never changes its rooms.
    const allowed =
      event != null &&
      (await canChangeSchedule(db, can, currentUser.id, scheduleId, congregationId)) &&
      (await canFillSchedule(db, can, currentUser.id, event, 'part', congregationId, scheduleId))
    if (!allowed || event == null) throw redirect('/programs')
    const ref = { scheduleId, roomId: parsed.data.roomId }
    const asker = { congregationId, actorId: currentUser.id }
    const said =
      parsed.data.intent === 'rename-room'
        ? await renameRoom(db, ref, parsed.data.name, asker)
        : await removeRoom(db, ref, { ...asker, event, ...context.get(congregationContext) })
    if (said == null) return data({ ok: true as const })
    if ('error' in said) return data({ ok: false as const, error: said.error }, { status: 400 })
    session.flash('success', said.message)
    logger.info(`Meeting room ${parsed.data.intent}. User: ${currentUser.id}. Event: ${eventId}.`)
    return data({ ok: true as const }, { headers: { 'Set-Cookie': await commitSession(session) } })
  })
}

type Asker = { congregationId: number; actorId: number }
type Said = { message: string } | { error: string } | null

/** « Renommer pour cette réunion »: a name another room has is refused, and said; the same name says nothing. */
async function renameRoom(db: TransactionClient, ref: MeetingRoomRef, name: string, asker: Asker): Promise<Said> {
  const { outcome } = await renameMeetingRoom(db, ref, name, asker.congregationId, asker.actorId)
  if (outcome === 'taken' || outcome === 'empty') return { error: m.programs_rooms_name_taken() }
  return outcome === 'renamed' ? { message: m.programs_rooms_renamed() } : null
}

/** « Retirer de cette réunion »: whoever it freed is told, on a published programme (notifyFreedRooms decides). */
async function removeRoom(
  db: TransactionClient,
  ref: MeetingRoomRef,
  asker: Asker & { event: Parameters<typeof notifyFreedRooms>[1]['event']; locale: string; timezone: string },
): Promise<Said> {
  const result = await removeMeetingRoom(db, ref, asker.congregationId, asker.actorId)
  if (result.outcome !== 'removed') return null
  const { event, congregationId, actorId, locale, timezone } = asker
  // Best-effort (dispatchAssignmentDiffs): a notice that fails is logged and never undoes the change.
  for (const freed of result.freed) {
    await notifyFreedRooms(db, { event, congregationId, actorId, locale, timezone }, freed)
  }
  return { message: m.programs_rooms_removed() }
}
