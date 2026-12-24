import { noticePartName } from '~/features/events/model/part-rooms'
import { defineNotificationType } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import ProgrammeAssignmentAssigned from '../emails/event-part-assigned'
import ProgrammeAssignmentUnassigned from '../emails/event-part-unassigned'
import ProgrammeAssignmentsList from '../emails/event-parts-list'
import { ASSIGNMENT_DELAY_MINUTES, PROGRAMME_ASSIGNMENT_TYPE } from './programme-assignment-type'
import {
  ASSIGNMENT_PAYLOAD,
  assignmentLine,
  batchKey,
  listEvent,
  listItems,
  listLines,
  listLink,
  PROGRAMME_CATEGORY,
} from './programme-notice-payload'

type AssignmentDefinitionArgs = Parameters<typeof defineNotificationType<typeof ASSIGNMENT_PAYLOAD>>[0]

interface AssignmentNoticeSpec {
  type: AssignmentDefinitionArgs['type']
  kind: 'assigned' | 'unassigned'
  label: () => string
  description: () => string
  routing: AssignmentDefinitionArgs['routing']
  subject: () => string
  groupSubject: () => string
  listSubject: () => string
  template: typeof ProgrammeAssignmentAssigned
}

/**
 * One person's assignment being given or taken away: the e-mail and the bell line for one, and one e-mail listing several
 * with the same batch. Only the copy, the routing and the template differ between the two.
 */
function assignmentNotification(spec: AssignmentNoticeSpec) {
  const Template = spec.template
  return defineNotificationType({
    type: spec.type,
    category: PROGRAMME_CATEGORY,
    label: spec.label,
    description: spec.description,
    // Only an account linked to a publisher record can be given a part or a service.
    audience: { member: true },
    routing: spec.routing,
    payload: ASSIGNMENT_PAYLOAD,
    subject: payload => (payload.group != null ? spec.groupSubject() : spec.subject()),
    renderEmail: ({ payload, recipient, congregation }) => (
      <Template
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
      title: payload.group != null ? spec.groupSubject() : spec.subject(),
      text: assignmentLine(payload),
      link: payload.link,
    }),
    batch: {
      key: batchKey,
      subject: () => spec.listSubject(),
      inbox: payloads => ({
        title: spec.listSubject(),
        text: listItems(listLines(payloads)),
        link: listLink(payloads),
      }),
      renderEmail: ({ payloads, recipient, congregation }) => (
        <ProgrammeAssignmentsList
          kind={spec.kind}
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
}

// A publisher (or their linked UserAccount) gets a new part or service-role
// assignment. Debounced 30 min — a safety net that lets a manager cancel an
// accidental release before the mail leaves. The long 2h window is no longer
// needed now that draft schedules don't notify at all.
export const programmeAssignmentAssigned = assignmentNotification({
  type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
  kind: 'assigned',
  label: () => m.notification_programme_assignment_assigned(),
  description: () => m.notification_programme_assignment_assigned_description(),
  routing: { debounceMinutes: ASSIGNMENT_DELAY_MINUTES, recipientStrategy: 'entity-user' },
  subject: () => m.email_programme_assigned_subject(),
  groupSubject: () => m.email_programme_group_assigned_subject(),
  listSubject: () => m.email_programme_list_assigned_subject(),
  template: ProgrammeAssignmentAssigned,
})

// Cancels a pending `assigned` for the same assignment+recipient; if none is
// pending (email already went out), sends an instant "cancelled" so the
// assignee gets the correction.
export const programmeAssignmentUnassigned = assignmentNotification({
  type: PROGRAMME_ASSIGNMENT_TYPE.unassigned,
  kind: 'unassigned',
  label: () => m.notification_programme_assignment_unassigned(),
  description: () => m.notification_programme_assignment_unassigned_description(),
  routing: {
    cancels: [PROGRAMME_ASSIGNMENT_TYPE.assigned],
    fallback: { debounceMinutes: 0, recipientStrategy: 'entity-user' },
  },
  subject: () => m.email_programme_unassigned_subject(),
  groupSubject: () => m.email_programme_group_unassigned_subject(),
  listSubject: () => m.email_programme_list_unassigned_subject(),
  template: ProgrammeAssignmentUnassigned,
})
