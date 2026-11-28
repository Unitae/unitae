import { z } from 'zod'
import { noticePartName } from '~/features/events/model/part-rooms'
import { defineNotificationType, manifest } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import ProgrammeAssignmentAssigned from '../emails/event-part-assigned'
import ProgrammeAssignmentUnassigned from '../emails/event-part-unassigned'
import { PROGRAMME_ROLES } from '../model/template-role'

const PROGRAMME_CATEGORY = { key: 'programme', label: () => m.notification_category_programme() }

// Central const so `AssignmentChangeType` (below) and the two `defineNotificationType`
// calls stay in lock-step. Renaming a key here breaks any consumer that still
// references the old string — the whole point of centralising is that TypeScript
// enforces the drift check instead of relying on a runtime handshake.
export const PROGRAMME_ASSIGNMENT_TYPE = {
  assigned: 'programme.assignment.assigned',
  unassigned: 'programme.assignment.unassigned',
} as const

export type AssignmentChangeType = (typeof PROGRAMME_ASSIGNMENT_TYPE)[keyof typeof PROGRAMME_ASSIGNMENT_TYPE]

const ASSIGNMENT_PAYLOAD = z.object({
  eventId: z.number().int().positive(),
  eventName: z.string(),
  eventDate: z.string(),
  assignmentName: z.string(),
  // The room of a part held in several, named in the e-mail in its reader's language. Absent from notices queued
  // before it, and for a part in one room.
  room: z.object({ name: z.string().nullable(), isMain: z.boolean() }).optional(),
  role: z.enum(PROGRAMME_ROLES),
  // Pre-resolved public URL (Board dynamic viewer or /board fallback). Baked
  // into the payload at notify() time — see resolveProgrammeLink.
  link: z.string(),
})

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
  routing: { debounceMinutes: 30, recipientStrategy: 'entity-user' },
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

// `manifest()` erases the payload generic so the central registry can iterate
// definitions without narrowing to a union. See defineNotificationType docs.
export const eventsNotifications = manifest(programmeAssignmentAssigned, programmeAssignmentUnassigned)
