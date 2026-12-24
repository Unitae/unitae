import { z } from 'zod'
import { noticePartName } from '~/features/events/model/part-rooms'
import { defineNotificationType } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { dayOf, startOfDay } from '~/shared/utils/calendar-day'
import { isValidTimezone } from '~/shared/utils/event-time'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatRelativeDay, upperFirst } from '~/shared/utils/relative-time'
import ProgrammeAssignmentsList from '../emails/event-parts-list'
import { PROGRAMME_ROLES } from '../model/template-role'

/** The evening's reminder of tomorrow's own assignments. */
export const ASSIGNMENT_REMINDER_TYPE = 'programme.assignment.reminder'
/** The evening's reminder of tomorrow's duties of a group, to its overseer and assistant. */
export const GROUP_DUTY_REMINDER_TYPE = 'programme.group-duty.reminder'

const REMINDER_ASSIGNMENT = z.object({
  eventId: z.number().int().positive(),
  eventName: z.string(),
  // When the event starts, written out in its reader's language when read, in the congregation's zone.
  startsAt: z.iso.datetime(),
  allDay: z.boolean(),
  assignmentName: z.string(),
  room: z.object({ name: z.string().nullable(), isMain: z.boolean() }).nullish(),
  role: z.enum(PROGRAMME_ROLES),
  // The group holding the duty: set on the group's reminder only (remindTomorrowsAssignments), whose line names it.
  group: z.string().nullish(),
  // The item it is about: withdrawing its schedule takes the line back (cancelPendingAssignmentNotices). Absent from the
  // reminders written before it.
  itemId: z.number().int().positive().nullish(),
})

/** One of tomorrow's assignments of the reminded person, or of the group they lead. */
export type ReminderAssignment = z.infer<typeof REMINDER_ASSIGNMENT>

/** A zone this runtime can write dates in: an unknown one would fail each time the bell reads the notice. */
const TIME_ZONE = z.string().refine(isValidTimezone)

/** What a reminder carries; checked when it is written (remindTomorrowsAssignments) and when it is read. */
export const REMINDER_PAYLOAD = z.object({
  timeZone: TIME_ZONE,
  assignments: z.array(REMINDER_ASSIGNMENT).min(1),
  link: z.string(),
})

type ReminderPayload = z.infer<typeof REMINDER_PAYLOAD>

/** When it starts ("09:30"), or "all day": the title says the day. In the reader's language. */
function whenOf(assignment: ReminderAssignment, timeZone: string): string {
  if (assignment.allDay) return m.reminder_all_day()
  return new Date(assignment.startsAt).toLocaleTimeString(getLocale(), { timeZone, hour: '2-digit', minute: '2-digit' })
}

/** In its room, or with its group ("Sample duty (NORTH)"). */
function nameOf(assignment: ReminderAssignment): string {
  const name = noticePartName(assignment.assignmentName, assignment.room)
  return assignment.group == null
    ? name
    : m.email_programme_group_line({ name, group: formatGroupName(assignment.group) })
}

const lines = (payload: ReminderPayload) =>
  payload.assignments.map((assignment, index) => ({
    id: String(index),
    assignment: nameOf(assignment),
    date: m.email_programme_list_line({ eventName: assignment.eventName, date: whenOf(assignment, payload.timeZone) }),
  }))

/** The reminded day said from the reader's today, in the congregation's zone; its assignments are all of one day. */
function dayWord(payload: ReminderPayload): string {
  return upperFirst(formatRelativeDay(remindedDay(payload), payload.timeZone))
}

/** The reminded day, in the congregation's zone: its assignments are all of one day. */
function remindedDay(payload: ReminderPayload): string {
  const [first] = payload.assignments
  // The payload lists one at least (checked when written and when read).
  if (first == null) throw new RangeError('A reminder without assignments')
  return dayOf(first.startsAt, payload.timeZone)
}

/**
 * A reminder is for the evening before: its e-mail says "tomorrow". Once that day has begun it comes too late, even for
 * an evening meeting, so one that waited until then never leaves.
 */
const expiresAt = (payload: ReminderPayload) => startOfDay(remindedDay(payload), payload.timeZone)

/** "Tomorrow: <assignment>", or how many when there are several. */
function titleOf(payload: ReminderPayload): string {
  const [only, ...others] = payload.assignments
  const day = dayWord(payload)
  return others.length === 0 && only != null
    ? m.reminder_assignment_title({ day, assignment: nameOf(only) })
    : m.reminder_assignments_title({ day, count: payload.assignments.length })
}

/** "Tomorrow, your group: <duty>", or how many when there are several. */
function groupTitleOf(payload: ReminderPayload): string {
  const [only, ...others] = payload.assignments
  const day = dayWord(payload)
  return others.length === 0 && only != null
    ? m.reminder_group_title({ day, assignment: noticePartName(only.assignmentName, only.room) })
    : m.reminder_group_titles({ day, count: payload.assignments.length })
}

/** The reader's lines under the bell, one after the other. */
const inboxText = (payload: ReminderPayload) =>
  lines(payload)
    .map(line => m.inbox_list_item({ assignment: line.assignment, date: line.date }))
    .join(' · ')

const EXAMPLE = {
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
}

// The evening before, from 18:00 in the congregation's zone (remindTomorrowsAssignments, run hourly by the reminders
// job). Written as a waiting notice leaving at once, so the evening's next run finds it and reminds nobody twice.
// `debounceMinutes` must stay above 0: only a delayed type is written as a waiting `NotificationEvent`, which that next
// run reads; an instant one would be sent each hour. `leavesAt` then makes it leave at the next pass.
export const programmeAssignmentReminder = defineNotificationType({
  type: ASSIGNMENT_REMINDER_TYPE,
  category: { key: 'programme', label: () => m.notification_category_programme() },
  label: () => m.notification_programme_assignment_reminder(),
  description: () => m.notification_programme_assignment_reminder_description(),
  audience: { member: true },
  routing: { debounceMinutes: 1, recipientStrategy: 'entity-user' },
  expiresAt,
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
  inbox: payload => ({ title: titleOf(payload), text: inboxText(payload), link: payload.link }),
  example: EXAMPLE,
})

// The same evening, to a group's overseer and assistant, for the duties their group holds tomorrow. Its own
// preference, listed on the notifications page for group leaders only (`audience: { groupLeader: true }`). Same delay
// rule as above.
export const programmeGroupDutyReminder = defineNotificationType({
  type: GROUP_DUTY_REMINDER_TYPE,
  category: { key: 'programme', label: () => m.notification_category_programme() },
  label: () => m.notification_programme_group_duty_reminder(),
  description: () => m.notification_programme_group_duty_reminder_description(),
  audience: { groupLeader: true },
  routing: { debounceMinutes: 1, recipientStrategy: 'entity-user' },
  expiresAt,
  payload: REMINDER_PAYLOAD,
  subject: payload => groupTitleOf(payload),
  renderEmail: ({ payload, recipient, congregation }) => (
    <ProgrammeAssignmentsList
      kind="groupReminder"
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      eventName={null}
      assignments={lines(payload)}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  // The group's duties only: no member's name.
  inbox: payload => ({ title: groupTitleOf(payload), text: inboxText(payload), link: payload.link }),
  example: { ...EXAMPLE, assignments: [{ ...EXAMPLE.assignments[0], role: 'servant' as const, group: 'North' }] },
})
