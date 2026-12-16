import { z } from 'zod'
import { noticePartName } from '~/features/events/model/part-rooms'
import { defineNotificationType } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import ProgrammeAssignmentsList from '../emails/event-parts-list'
import { PROGRAMME_ROLES } from '../model/template-role'

/** The evening's reminder of tomorrow's own assignments. */
export const ASSIGNMENT_REMINDER_TYPE = 'programme.assignment.reminder'

const REMINDER_ASSIGNMENT = z.object({
  eventId: z.number().int().positive(),
  eventName: z.string(),
  // When the event starts, written out in its reader's language when read, in the congregation's zone.
  startsAt: z.string(),
  allDay: z.boolean(),
  assignmentName: z.string(),
  room: z.object({ name: z.string().nullable(), isMain: z.boolean() }).nullish(),
  role: z.enum(PROGRAMME_ROLES),
})

/** One of tomorrow's assignments of the reminded person. */
export type ReminderAssignment = z.infer<typeof REMINDER_ASSIGNMENT>

const REMINDER_PAYLOAD = z.object({
  timeZone: z.string(),
  assignments: z.array(REMINDER_ASSIGNMENT).min(1),
  link: z.string(),
})

type ReminderPayload = z.infer<typeof REMINDER_PAYLOAD>

/** « jeudi 17 décembre, 09:30 », or the day alone for an event of the whole day: in the reader's language. */
function whenOf(assignment: ReminderAssignment, timeZone: string): string {
  const startsAt = new Date(assignment.startsAt)
  const day = startsAt.toLocaleDateString(getLocale(), { timeZone, weekday: 'long', day: 'numeric', month: 'long' })
  if (assignment.allDay) return day
  const time = startsAt.toLocaleTimeString(getLocale(), { timeZone, hour: '2-digit', minute: '2-digit' })
  return m.reminder_assignment_when({ day, time })
}

const nameOf = (assignment: ReminderAssignment) => noticePartName(assignment.assignmentName, assignment.room)

const lines = (payload: ReminderPayload) =>
  payload.assignments.map((assignment, index) => ({
    id: String(index),
    assignment: nameOf(assignment),
    date: m.email_programme_list_line({ eventName: assignment.eventName, date: whenOf(assignment, payload.timeZone) }),
  }))

/** « Demain : Conducteur », or how many when there are several. */
function titleOf(payload: ReminderPayload): string {
  const [only, ...others] = payload.assignments
  return others.length === 0 && only != null
    ? m.reminder_assignment_title({ assignment: nameOf(only) })
    : m.reminder_assignments_title({ count: payload.assignments.length })
}

// The evening before, from 18:00 in the congregation's zone (remindTomorrowsAssignments, run hourly by the reminders
// job). Written as a waiting notice leaving at once, so the evening's next run finds it and reminds nobody twice.
export const programmeAssignmentReminder = defineNotificationType({
  type: ASSIGNMENT_REMINDER_TYPE,
  category: { key: 'programme', label: () => m.notification_category_programme() },
  label: () => m.notification_programme_assignment_reminder(),
  description: () => m.notification_programme_assignment_reminder_description(),
  audience: { member: true },
  routing: { debounceMinutes: 1, recipientStrategy: 'entity-user' },
  payload: REMINDER_PAYLOAD,
  subject: payload => titleOf(payload),
  renderEmail: ({ payload, recipient, congregation }) => (
    <ProgrammeAssignmentsList
      kind="reminder"
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      eventName={null}
      assignments={lines(payload)}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  // The reader's own assignments only: never another person's name, which a lock screen would show.
  inbox: payload => ({
    title: titleOf(payload),
    text: lines(payload)
      .map(line => m.inbox_list_item({ assignment: line.assignment, date: line.date }))
      .join(' · '),
    link: payload.link,
  }),
  example: {
    timeZone: 'Europe/Paris',
    assignments: [
      {
        eventId: 1,
        eventName: 'Sample meeting',
        startsAt: '2026-12-17T18:00:00.000Z',
        allDay: false,
        assignmentName: 'Sample part',
        role: 'speaker' as const,
      },
    ],
    link: '/board',
  },
})
