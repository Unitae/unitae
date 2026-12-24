import { z } from 'zod'
import { defineNotificationType } from '~/features/notifications'
import * as m from '~/i18n/paraglide/messages'
import ProgrammeAssignmentMoved from '../emails/event-part-moved'
import { PROGRAMME_ROLES } from '../model/template-role'
import { PROGRAMME_ASSIGNMENT_TYPE } from './programme-assignment-type'
import { lineName, PROGRAMME_CATEGORY } from './programme-notice-payload'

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
export const programmeAssignmentMoved = defineNotificationType({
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
