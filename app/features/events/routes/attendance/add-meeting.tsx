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

/** The attendance page of the service year `day` falls in, with that meeting open beside the list. */
function meetingPage(day: string, eventId: number): string {
  const serviceYear = toServiceYear(Number(day.slice(5, 7)) - 1, Number(day.slice(0, 4)))
  return `/attendance?year=${serviceYear}&meeting=${eventId}`
}

type Field = keyof AddMeetingRefusal['errors']
const FIELDS: readonly string[] = ['templateId', 'day', 'startTime', 'endTime'] satisfies Field[]

/** The dialog's field a refusal shows under: its own, else the type's (e.g. `audience`, which the meeting takes from its type). */
const fieldOf = (field: string | number | symbol | undefined): Field =>
  typeof field === 'string' && FIELDS.includes(field) ? (field as Field) : 'templateId'

/**
 * "Add a meeting", for whoever corrects attendance: a meeting of a counted type on a day up to today, with no schedule.
 * Then the attendance page of its service year, with the meeting open beside the list to enter its counts.
 */
export async function action({ request, context }: Route.ActionArgs) {
  if (!attendanceRights(context.get(permissionsContext)).canCorrect) throw redirect('/attendance')
  const formData = await request.formData()
  const parsed = attendanceMeetingSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    const errors: AddMeetingRefusal['errors'] = {}
    for (const issue of parsed.error.issues) errors[fieldOf(issue.path[0])] ??= issue.message
    return data({ errors } satisfies AddMeetingRefusal, { status: 400 })
  }

  const account = context.get(currentAccountContext)
  const { timezone } = context.get(congregationContext)
  const ctx = { congregationId: account.congregationId, timezone, actorId: account.id }
  const { day } = parsed.data
  let id: number
  try {
    id = (await withScopeFromContext(context, db => addMeeting(db, parsed.data, ctx))).id
  } catch (error) {
    // Refused before anything was written: the transaction has rolled back, the dialog says why.
    if (error instanceof ProgrammeExistsError) {
      // The meeting it already has, to open and count instead.
      const refusal = { errors: { day: m.attendance_add_error_exists() }, existing: meetingPage(day, error.eventId) }
      return data(refusal satisfies AddMeetingRefusal, { status: 409 })
    }
    if (error instanceof ValidationError) {
      return data({ errors: { [fieldOf(error.field)]: error.message } } satisfies AddMeetingRefusal, { status: 400 })
    }
    if (error instanceof NotFoundError) {
      return data({ errors: { templateId: m.attendance_add_error_type() } } satisfies AddMeetingRefusal, {
        status: 404,
      })
    }
    throw error
  }

  const session = await getSession(request.headers.get('Cookie'))
  session.flash('success', m.attendance_add_success())
  return redirect(meetingPage(day, id), { headers: { 'Set-Cookie': await commitSession(session) } })
}
