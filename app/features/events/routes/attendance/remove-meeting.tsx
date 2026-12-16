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
 * "Remove this meeting", from the meeting's panel on the attendance page, for whoever corrects attendance: the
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
    // Said by the layout once the page has reloaded: the panel holding the menu closes with the meeting gone, whether
    // removed here or deleted meanwhile (said, never taken for a removal).
    const session = await getSession(request.headers.get('Cookie'))
    if (removed) session.flash('success', m.attendance_remove_success())
    else session.flash('error', m.attendance_error_missing())
    const result: RemoveMeetingResult = removed ? { ok: true } : { ok: false, message: m.attendance_error_missing() }
    return data(result, { headers: { 'Set-Cookie': await commitSession(session) } })
  } catch (error) {
    // Answered as a success, so the page reloads: what the menu offers follows what changed (a schedule given since).
    if (error instanceof ConflictError) return { ok: false, message: error.message } satisfies RemoveMeetingResult
    throw error
  }
}
