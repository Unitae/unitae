import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { attendanceRights } from '~/features/events/model/attendance-access'
import type { AddMeetingRefusal } from '~/features/events/model/attendance-adding'
import { attendanceMeetingSchema } from '~/features/events/schemas/attendance-meeting.schema'
import { addMeeting } from '~/features/events/server/attendance-meetings.server'
import { ProgrammeExistsError } from '~/features/events/server/programme-creation.server'
import { toServiceYear } from '~/features/publishers'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { NotFoundError, ValidationError } from '~/shared/errors/app-error.server'

import type { Route } from './+types/add-meeting'

export function loader(_args: Route.LoaderArgs) {
  throw redirect('/attendance')
}

/**
 * « Ajouter une réunion », for whoever corrects attendance: a meeting of a counted type on a day up to today, with no
 * schedule. Then the attendance page of its service year, with the meeting open beside the list to enter its counts.
 */
export async function action({ request, context }: Route.ActionArgs) {
  if (!attendanceRights(context.get(permissionsContext)).canCorrect) throw redirect('/attendance')
  const formData = await request.formData()
  const parsed = attendanceMeetingSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    const errors: AddMeetingRefusal['errors'] = {}
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof AddMeetingRefusal['errors']
      errors[field] ??= issue.message
    }
    return data({ errors } satisfies AddMeetingRefusal, { status: 400 })
  }

  const account = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  const ctx = { congregationId: account.congregationId, timezone, actorId: account.id }
  let id: number
  try {
    id = (await withScopeFromContext(context, db => addMeeting(db, parsed.data, ctx))).id
  } catch (error) {
    // Refused before anything was written: the transaction has rolled back, the dialog says why.
    if (error instanceof ProgrammeExistsError) {
      return data({ errors: { day: m.attendance_add_error_exists() } } satisfies AddMeetingRefusal, { status: 409 })
    }
    if (error instanceof ValidationError) {
      const field = error.field === 'audience' ? 'templateId' : error.field
      return data({ errors: { [field]: error.message } } satisfies AddMeetingRefusal, { status: 400 })
    }
    if (error instanceof NotFoundError) {
      return data({ errors: { templateId: m.attendance_add_error_type() } } satisfies AddMeetingRefusal, {
        status: 404,
      })
    }
    throw error
  }

  const { day } = parsed.data
  const serviceYear = toServiceYear(Number(day.slice(5, 7)) - 1, Number(day.slice(0, 4)))
  const session = await getSession(request.headers.get('Cookie'))
  session.flash('success', m.attendance_add_success())
  return redirect(`/attendance?year=${serviceYear}&meeting=${id}`, {
    headers: { 'Set-Cookie': await commitSession(session) },
  })
}
