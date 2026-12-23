import { data, redirect } from 'react-router'
import { attendanceRights } from '~/features/attendance/model/attendance-access'
import type { RemoveMeetingResult } from '~/features/attendance/model/attendance-adding'
import { removeMeeting } from '~/features/attendance/server/attendance-meetings.server'
import { commitSession, getSession } from '~/features/authentication/index.server'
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
 * meeting and its counts go, while it holds no schedule. What became of it is said by the layout once the page has
 * reloaded, whether the menu is still there or not: a refusal can take the meeting off the list too (its type no
 * longer counted).
 */
export async function action({ request, params, context }: Route.ActionArgs) {
  if (!attendanceRights(context.get(permissionsContext)).canCorrect) throw redirect('/attendance')
  const eventId = requireParamId(params.id)
  const account = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  const ctx = { congregationId: account.congregationId, timezone, actorId: account.id }
  const session = await getSession(request.headers.get('Cookie'))
  const say = async (result: RemoveMeetingResult, kind: 'success' | 'error', message: string) => {
    session.flash(kind, message)
    return data(result, { headers: { 'Set-Cookie': await commitSession(session) } })
  }
  try {
    const removed = await withScopeFromContext(context, db => removeMeeting(db, eventId, ctx))
    // Deleted meanwhile: said, never taken for a removal.
    if (!removed) return say({ ok: false }, 'error', m.attendance_error_missing())
    return say({ ok: true }, 'success', m.attendance_remove_success())
  } catch (error) {
    // Answered with a 200, not a 409, so the router revalidates: the menu then follows what changed (a schedule given
    // since).
    if (error instanceof ConflictError) return say({ ok: false }, 'error', error.message)
    throw error
  }
}
