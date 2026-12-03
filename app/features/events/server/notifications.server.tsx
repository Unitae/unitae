import { z } from 'zod'
import { noticePartName } from '~/features/events/model/part-rooms'
import { defineNotificationType, manifest } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import ProgrammeAssignmentAssigned from '../emails/event-part-assigned'
import ProgrammeAssignmentMoved from '../emails/event-part-moved'
import ProgrammeAssignmentUnassigned from '../emails/event-part-unassigned'
import ProgrammeAssignmentsCancelled from '../emails/event-parts-cancelled'
import { PROGRAMME_ROLES } from '../model/template-role'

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

/** A change to one assignment; the two others list several, told on their own (tellMoved, tellCancelled). */
export type AssignmentChangeType = Exclude<
  (typeof PROGRAMME_ASSIGNMENT_TYPE)[keyof typeof PROGRAMME_ASSIGNMENT_TYPE],
  typeof PROGRAMME_ASSIGNMENT_TYPE.moved | typeof PROGRAMME_ASSIGNMENT_TYPE.cancelled
>

const ASSIGNMENT_PAYLOAD = z.object({
  eventId: z.number().int().positive(),
  eventName: z.string(),
  eventDate: z.string(),
  assignmentName: z.string(),
  // The room of a part held in several, named in the e-mail in its reader's language. Absent from notices queued
  // before it, and for a part in one room.
  room: z.object({ name: z.string().nullable(), isMain: z.boolean() }).nullish(),
  role: z.enum(PROGRAMME_ROLES),
  // Pre-resolved public URL (Board dynamic viewer or /board fallback). Baked
  // into the payload at notify() time — see resolveProgrammeLink.
  link: z.string(),
})

/** How long an assignment waits before it is told: undone meanwhile, it never is. */
export const ASSIGNED_DEBOUNCE_MINUTES = 30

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
  routing: { debounceMinutes: ASSIGNED_DEBOUNCE_MINUTES, recipientStrategy: 'entity-user' },
  payload: ASSIGNMENT_PAYLOAD,
  subject: () => m.email_programme_assigned_subject(),
  renderEmail: ({ payload, recipient, congregation }) => (
    <ProgrammeAssignmentAssigned
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      eventName={payload.eventName}
      eventDate={payload.eventDate}
      assignmentName={noticePartName(payload.assignmentName, payload.room)}
      role={payload.role}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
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
  subject: () => m.email_programme_unassigned_subject(),
  renderEmail: ({ payload, recipient, congregation }) => (
    <ProgrammeAssignmentUnassigned
      email={recipient.email}
      firstname={recipient.firstname ?? undefined}
      eventName={payload.eventName}
      eventDate={payload.eventDate}
      assignmentName={noticePartName(payload.assignmentName, payload.room)}
      role={payload.role}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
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

// A repetition's change of day or hours moved events whose schedule is published (D67): one e-mail per person, listing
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
        assignment: noticePartName(move.assignmentName, move.room),
        before: move.before,
        after: move.after,
      }))}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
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
  /** Repetitions its reader is named in that stop, instead of their dates. */
  stopped: z.array(
    z.object({
      ruleId: z.number().int().positive(),
      /** « chaque mercredi à 9:30 ». */
      when: z.string(),
      duties: z.string(),
      /** Its last day, written out; null when it never takes place. */
      lastDay: z.string().nullable(),
    }),
  ),
  assignments: z.array(
    z.object({
      itemId: z.number().int().positive(),
      assignmentName: z.string(),
      room: z.object({ name: z.string().nullable(), isMain: z.boolean() }).nullish(),
      role: z.enum(PROGRAMME_ROLES),
      date: z.string(),
    }),
  ),
  link: z.string(),
})

/** What one person is told goes: a repetition that stops, assignments cancelled. */
export type CancelledNotice = z.infer<typeof CANCELLED_PAYLOAD>

/** What a waiting notice says goes; nothing when it can't be read, or there is none. */
export function readCancelledPayload(stored: unknown): CancelledNotice {
  const nothing: CancelledNotice = { eventName: '', stopped: [], assignments: [], link: '/board' }
  if (stored == null) return nothing
  try {
    const parsed = CANCELLED_PAYLOAD.safeParse(typeof stored === 'string' ? JSON.parse(stored) : stored)
    return parsed.success ? parsed.data : nothing
  } catch {
    return nothing
  }
}

/**
 * The stops its reader is told of: not one that never takes place beside one that stops and reads the same, its change to
 * come of which they know nothing apart. It is kept all the same, for when that one goes on after all.
 */
export function shownStops(stopped: CancelledNotice['stopped']): CancelledNotice['stopped'] {
  const keyOf = (line: { when: string; duties: string }) => `${line.when}|${line.duties}`
  const stops = new Set(stopped.filter(line => line.lastDay != null).map(keyOf))
  return stopped.filter(line => line.lastDay != null || !stops.has(keyOf(line)))
}

// A repetition stopped, or an event kind deleted, took events with published schedules (D67, D78): one e-mail per
// person. Debounced like an assignment, so a repetition stopped by mistake and put back says only what did go.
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
      stopped={shownStops(payload.stopped)}
      assignments={payload.assignments.map(each => ({
        id: `${each.itemId}-${each.role}-${each.room?.name ?? ''}`,
        assignment: noticePartName(each.assignmentName, each.room),
        date: each.date,
      }))}
      link={payload.link}
      baseUrl={congregation.baseUrl}
      platformName={congregation.displayName}
    />
  ),
  example: {
    eventName: 'Sample meeting',
    stopped: [{ ruleId: 1, when: 'every Wednesday at 9:30', duties: 'Sample duty', lastDay: '8 Dec' }],
    assignments: [{ itemId: 1, assignmentName: 'Sample part', role: 'speaker' as const, date: 'Wed 16 Dec 19:30' }],
    link: '/board',
  },
})

// `manifest()` erases the payload generic so the central registry can iterate
// definitions without narrowing to a union. See defineNotificationType docs.
export const eventsNotifications = manifest(
  programmeAssignmentAssigned,
  programmeAssignmentUnassigned,
  programmeAssignmentMoved,
  programmeAssignmentsCancelled,
)
