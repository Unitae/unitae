import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { attendanceRights } from '~/features/events/model/attendance-access'
import type { RemoveMeetingResult } from '~/features/events/model/attendance-adding'
import { removeMeeting } from '~/features/events/server/attendance-meetings.server'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { ConflictError } from '~/shared/errors/app-error.server'
import { requireParamId } from '~/shared/utils/params.server'

import type { Route } from './+types/remove-meeting'

export function loader(_args: Route.LoaderArgs) {
  throw redirect('/attendance')
}

/**
 * « Supprimer la réunion », from the meeting's panel on the attendance page, for whoever corrects attendance: the
 * meeting and its counts go, while it holds no schedule. Answers what became of it for the panel to say.
 */
export async function action({ request, params, context }: Route.ActionArgs) {
  if (!attendanceRights(context.get(permissionsContext)).canCorrect) throw redirect('/attendance')
  const eventId = requireParamId(params.id)
  const account = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  const ctx = { congregationId: account.congregationId, timezone, actorId: account.id }
  try {
    const removed = await withScopeFromContext(context, db => removeMeeting(db, eventId, ctx))
    // Gone already, deleted meanwhile: said, never taken for a removal.
    if (!removed) return data({ ok: false, message: m.attendance_error_missing() } satisfies RemoveMeetingResult)
    // Said by the layout once the page has reloaded: the panel holding the menu closes with the meeting gone.
    const session = await getSession(request.headers.get('Cookie'))
    session.flash('success', m.attendance_remove_success())
    return data({ ok: true } satisfies RemoveMeetingResult, { headers: { 'Set-Cookie': await commitSession(session) } })
  } catch (error) {
    if (error instanceof ConflictError) {
      return data({ ok: false, message: error.message } satisfies RemoveMeetingResult, { status: 409 })
    }
    throw error
  }
}
