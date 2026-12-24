import { z } from 'zod'
import { defineNotificationType } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import ProgrammeAssignmentsCancelled from '../emails/event-parts-cancelled'
import { PROGRAMME_ROLES } from '../model/template-role'
import { PROGRAMME_ASSIGNMENT_TYPE } from './programme-assignment-type'
import { lineName, listItems, PROGRAMME_CATEGORY } from './programme-notice-payload'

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
export const programmeAssignmentsCancelled = defineNotificationType({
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
