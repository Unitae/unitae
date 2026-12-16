import { z } from 'zod'
import { type NoticeRoom, noticePartName } from '~/features/events/model/part-rooms'
import { defineNotificationType, manifest } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import { formatGroupName } from '~/shared/utils/format-group-name'
import ProgrammeAssignmentAssigned from '../emails/event-part-assigned'
import ProgrammeAssignmentMoved from '../emails/event-part-moved'
import ProgrammeAssignmentUnassigned from '../emails/event-part-unassigned'
import ProgrammeAssignmentsCancelled from '../emails/event-parts-cancelled'
import ProgrammeAssignmentsList from '../emails/event-parts-list'
import { PROGRAMME_ROLES } from '../model/template-role'
import { programmeAssignmentReminder, programmeGroupDutyReminder } from './reminder-notifications.server'

const PROGRAMME_CATEGORY = { key: 'programme', label: () => m.notification_category_programme() }

// Central const so `AssignmentChangeType` (below) and the two `defineNotificationType`
// calls stay in lock-step. Renaming a key here breaks any consumer that still
// references the old string — the whole point of centralising is that TypeScript
// enforces the drift check instead of relying on a runtime handshake.
export const PROGRAMME_ASSIGNMENT_TYPE = {
  assigned: 'programme.assignment.assigned',
  unassigned: 'programme.assignment.unassigned',
  moved: 'programme.assignment.moved',
  cancelled: 'programme.assignment.cancelled',
} as const

/** How long an assignment's notice waits, for a mistake to be put right before it leaves. */
export const ASSIGNMENT_DELAY_MINUTES = 30

/** A change to one assignment; the two others list several, told on their own (tellMoved, tellCancelled). */
export type AssignmentChangeType = Exclude<
  (typeof PROGRAMME_ASSIGNMENT_TYPE)[keyof typeof PROGRAMME_ASSIGNMENT_TYPE],
  typeof PROGRAMME_ASSIGNMENT_TYPE.moved | typeof PROGRAMME_ASSIGNMENT_TYPE.cancelled
>

/** An assignment in a list: in its room, or its group's (« Confluence (GROUPE NORD) »). */
function lineName(line: { assignmentName: string; room?: NoticeRoom | null; group?: string | null }): string {
  const name = noticePartName(line.assignmentName, line.room)
  return line.group == null ? name : m.email_programme_group_line({ name, group: formatGroupName(line.group) })
}

const ASSIGNMENT_PAYLOAD = z.object({
  eventId: z.number().int().positive(),
  eventName: z.string(),
  eventDate: z.string(),
  assignmentName: z.string(),
  // The room of a part held in several, named in the e-mail in its reader's language. Absent from notices queued
  // before it, and for a part in one room.
  room: z.object({ name: z.string().nullable(), isMain: z.boolean() }).nullish(),
  role: z.enum(PROGRAMME_ROLES),
  // The group its reader leads, when the duty is the group's. Absent for a person's, and from notices queued before it.
  group: z.string().nullish(),
  // Told in one e-mail with the others of the same recipient and batch leaving with it: those the recurring-events job
  // publishes in a night, or a repetition's change gives or takes away. Absent from what a person does to one event, and
  // from notices queued before it.
  batch: z.string().nullish(),
  // When the event starts, of a batch's « annulée »: given back before it leaves, at the same moment, it is told nobody.
  startsAt: z.string().nullish(),
  // Pre-resolved public URL (Board dynamic viewer or /board fallback). Baked
  // into the payload at notify time — see resolveProgrammeLink.
  link: z.string(),
})

type AssignmentPayload = z.infer<typeof ASSIGNMENT_PAYLOAD>

const batchKey = (payload: AssignmentPayload) => payload.batch ?? null

/** Where a list leads: the document its assignments are all in, its own event put aside; the board otherwise. */
function listLink(payloads: AssignmentPayload[]): string {
  const [first, ...others] = payloads.map(payload => payload.link.split('?')[0])
  return first != null && others.every(link => link === first) ? first : '/board'
}

/** The event they are all of, which the e-mail names once; null when they are of several, each line naming its own. */
function listEvent(payloads: AssignmentPayload[]): string | null {
  const [first, ...others] = payloads.map(payload => payload.eventName)
  return first != null && others.every(name => name === first) ? first : null
}

/** One assignment under the bell: what it is, when, at which meeting. */
const assignmentLine = (payload: AssignmentPayload) =>
  m.inbox_assignment_line({ assignment: lineName(payload), date: payload.eventDate, eventName: payload.eventName })

/** Several under the bell: each with its date; the meeting is not named. */
const listItems = (items: { assignment: string; date: string }[]) =>
  items.map(item => m.inbox_list_item(item)).join(' · ')

const listLines = (payloads: AssignmentPayload[]) =>
  payloads.map((payload, index) => ({
    id: String(index),
    assignment: lineName(payload),
    date:
      listEvent(payloads) == null
        ? m.email_programme_list_line({ eventName: payload.eventName, date: payload.eventDate })
        : payload.eventDate,
  }))

// A publisher (or their linked UserAccount) gets a new part or service-role
// assignment. Debounced 30 min — a safety net that lets a manager cancel an
// accidental release before the mail leaves. The long 2h window is no longer
// needed now that draft schedules don't notify at all.
const programmeAssignmentAssigned = defineNotificationType({
  type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
  category: PROGRAMME_CATEGORY,
  label: () => m.notification_programme_assignment_assigned(),
  description: () => m.notification_programme_assignment_assigned_description(),
  // Only an account linked to a publisher record can be given a part or a service.
  audience: { member: true },
  routing: { debounceMinutes: ASSIGNMENT_DELAY_MINUTES, recipientStrategy: 'entity-user' },
  payload: ASSIGNMENT_PAYLOAD,
  subject: payload =>
    payload.group != null ? m.email_programme_group_assigned_subject() : m.email_programme_assigned_subject(),
  renderEmail: ({ payload, recipient, congregation }) => (
    <ProgrammeAssignmentAssigned
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      eventName={payload.eventName}
      eventDate={payload.eventDate}
      assignmentName={noticePartName(payload.assignmentName, payload.room)}
      role={payload.role}
      group={payload.group ?? undefined}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  inbox: payload => ({
    title: payload.group != null ? m.email_programme_group_assigned_subject() : m.email_programme_assigned_subject(),
    text: assignmentLine(payload),
    link: payload.link,
  }),
  batch: {
    key: batchKey,
    subject: () => m.email_programme_list_assigned_subject(),
    inbox: payloads => ({
      title: m.email_programme_list_assigned_subject(),
      text: listItems(listLines(payloads)),
      link: listLink(payloads),
    }),
    renderEmail: ({ payloads, recipient, congregation }) => (
      <ProgrammeAssignmentsList
        kind="assigned"
        email={recipient.email}
        firstname={recipient.firstname ?? undefined}
        eventName={listEvent(payloads)}
        assignments={listLines(payloads)}
        link={listLink(payloads)}
        baseUrl={congregation.baseUrl}
        platformName={congregation.displayName}
      />
    ),
  },
  example: {
    eventId: 1,
    eventName: 'Sample meeting',
    eventDate: 'Monday, 20 July 2026',
    assignmentName: 'Sample part',
    role: 'speaker' as const,
    link: '/board/dynamic/1/viewer?eventId=1',
  },
})

// Cancels a pending `assigned` for the same assignment+recipient; if none is
// pending (email already went out), sends an instant "cancelled" so the
// assignee gets the correction.
const programmeAssignmentUnassigned = defineNotificationType({
  type: PROGRAMME_ASSIGNMENT_TYPE.unassigned,
  category: PROGRAMME_CATEGORY,
  label: () => m.notification_programme_assignment_unassigned(),
  description: () => m.notification_programme_assignment_unassigned_description(),
  audience: { member: true },
  routing: {
    cancels: [PROGRAMME_ASSIGNMENT_TYPE.assigned],
    fallback: { debounceMinutes: 0, recipientStrategy: 'entity-user' },
  },
  payload: ASSIGNMENT_PAYLOAD,
  subject: payload =>
    payload.group != null ? m.email_programme_group_unassigned_subject() : m.email_programme_unassigned_subject(),
  renderEmail: ({ payload, recipient, congregation }) => (
    <ProgrammeAssignmentUnassigned
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      eventName={payload.eventName}
      eventDate={payload.eventDate}
      assignmentName={noticePartName(payload.assignmentName, payload.room)}
      role={payload.role}
      group={payload.group ?? undefined}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  inbox: payload => ({
    title:
      payload.group != null ? m.email_programme_group_unassigned_subject() : m.email_programme_unassigned_subject(),
    text: assignmentLine(payload),
    link: payload.link,
  }),
  batch: {
    key: batchKey,
    subject: () => m.email_programme_list_unassigned_subject(),
    inbox: payloads => ({
      title: m.email_programme_list_unassigned_subject(),
      text: listItems(listLines(payloads)),
      link: listLink(payloads),
    }),
    renderEmail: ({ payloads, recipient, congregation }) => (
      <ProgrammeAssignmentsList
        kind="unassigned"
        email={recipient.email}
        firstname={recipient.firstname ?? undefined}
        eventName={listEvent(payloads)}
        assignments={listLines(payloads)}
        link={listLink(payloads)}
        baseUrl={congregation.baseUrl}
        platformName={congregation.displayName}
      />
    ),
  },
  example: {
    eventId: 1,
    eventName: 'Sample meeting',
    eventDate: 'Monday, 20 July 2026',
    assignmentName: 'Sample part',
    role: 'speaker' as const,
    link: '/board/dynamic/1/viewer?eventId=1',
  },
})

const MOVED_ASSIGNMENT = z.object({
  itemId: z.number().int().positive(),
  assignmentName: z.string(),
  room: z.object({ name: z.string().nullable(), isMain: z.boolean() }).nullish(),
  role: z.enum(PROGRAMME_ROLES),
  group: z.string().nullish(),
  // Already written out in its sender's language, like the dates of the other notices.
  before: z.string(),
  after: z.string(),
})

/** One assignment a repetition's change moved, from the date it had to the one it has. */
export type MovedAssignment = z.infer<typeof MOVED_ASSIGNMENT>

const MOVED_PAYLOAD = z.object({
  eventName: z.string(),
  /** When the repetition's events now take place: « chaque mercredi à 19:30, à partir du 9 déc. ». */
  eventDate: z.string(),
  moves: z.array(MOVED_ASSIGNMENT).min(1),
  link: z.string(),
})

/** The moves a waiting notice holds; none when it can't be read, or there is none. */
export function readMovedPayload(stored: unknown): MovedAssignment[] {
  if (stored == null) return []
  try {
    const parsed = MOVED_PAYLOAD.safeParse(typeof stored === 'string' ? JSON.parse(stored) : stored)
    return parsed.success ? parsed.data.moves : []
  } catch {
    return []
  }
}

// A repetition's change of day or hours moved events whose schedule is published: one e-mail per person, listing
// their moved assignments. Debounced like an assignment, so a change put right within the half hour is told once.
const programmeAssignmentMoved = defineNotificationType({
  type: PROGRAMME_ASSIGNMENT_TYPE.moved,
  category: PROGRAMME_CATEGORY,
  label: () => m.notification_programme_assignment_moved(),
  description: () => m.notification_programme_assignment_moved_description(),
  audience: { member: true },
  routing: { debounceMinutes: 30, recipientStrategy: 'entity-user' },
  payload: MOVED_PAYLOAD,
  subject: () => m.email_programme_moved_subject(),
  renderEmail: ({ payload, recipient, congregation }) => (
    <ProgrammeAssignmentMoved
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      eventName={payload.eventName}
      eventDate={payload.eventDate}
      moves={payload.moves.map(move => ({
        id: `${move.itemId}-${move.role}-${move.room?.name ?? ''}`,
        assignment: lineName(move),
        before: move.before,
        after: move.after,
      }))}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  inbox: payload => ({
    title: m.email_programme_moved_subject(),
    text: payload.moves
      .map(move => m.inbox_moved_item({ assignment: lineName(move), before: move.before, after: move.after }))
      .join(' · '),
    link: payload.link,
  }),
  example: {
    eventName: 'Sample meeting',
    eventDate: 'every Wednesday at 19:30, from 9 Dec',
    moves: [
      {
        itemId: 1,
        assignmentName: 'Sample part',
        role: 'speaker' as const,
        before: 'Thu 10 Dec 19:00',
        after: 'Wed 9 Dec 19:30',
      },
    ],
    link: '/board',
  },
})

const CANCELLED_PAYLOAD = z.object({
  eventName: z.string(),
  assignments: z.array(
    z.object({
      itemId: z.number().int().positive(),
      assignmentName: z.string(),
      room: z.object({ name: z.string().nullable(), isMain: z.boolean() }).nullish(),
      role: z.enum(PROGRAMME_ROLES),
      group: z.string().nullish(),
      date: z.string(),
    }),
  ),
  link: z.string(),
})

/** What one person is told goes: their assignments cancelled. */
export type CancelledNotice = z.infer<typeof CANCELLED_PAYLOAD>

/** What a waiting notice says goes; nothing when it can't be read, or there is none. */
export function readCancelledPayload(stored: unknown): CancelledNotice {
  const nothing: CancelledNotice = { eventName: '', assignments: [], link: '/board' }
  if (stored == null) return nothing
  try {
    const parsed = CANCELLED_PAYLOAD.safeParse(typeof stored === 'string' ? JSON.parse(stored) : stored)
    return parsed.success ? parsed.data : nothing
  } catch {
    return nothing
  }
}

// A repetition stopped, or an event kind deleted, took events with published schedules: one e-mail per
// person, with their dates. Debounced like an assignment, so a repetition stopped again says it all at once.
const programmeAssignmentsCancelled = defineNotificationType({
  type: PROGRAMME_ASSIGNMENT_TYPE.cancelled,
  category: PROGRAMME_CATEGORY,
  label: () => m.notification_programme_assignment_cancelled(),
  description: () => m.notification_programme_assignment_cancelled_description(),
  audience: { member: true },
  routing: { debounceMinutes: 30, recipientStrategy: 'entity-user' },
  payload: CANCELLED_PAYLOAD,
  subject: () => m.email_programme_cancelled_subject(),
  renderEmail: ({ payload, recipient, congregation }) => (
    <ProgrammeAssignmentsCancelled
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      eventName={payload.eventName}
      assignments={payload.assignments.map(each => ({
        id: `${each.itemId}-${each.role}-${each.room?.name ?? ''}`,
        assignment: lineName(each),
        date: each.date,
      }))}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  inbox: payload => ({
    title: m.email_programme_cancelled_subject(),
    text: listItems(payload.assignments.map(each => ({ assignment: lineName(each), date: each.date }))),
    link: payload.link,
  }),
  example: {
    eventName: 'Sample meeting',
    assignments: [{ itemId: 1, assignmentName: 'Sample part', role: 'speaker' as const, date: 'Wed 16 Dec 19:30' }],
    link: '/board',
  },
})

// `manifest` erases the payload generic so the central registry can iterate
// definitions without narrowing to a union. See defineNotificationType docs.
export const eventsNotifications = manifest(
  programmeAssignmentAssigned,
  programmeAssignmentUnassigned,
  programmeAssignmentMoved,
  programmeAssignmentsCancelled,
  programmeAssignmentReminder,
  programmeGroupDutyReminder,
)
