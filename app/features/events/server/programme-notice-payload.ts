import { z } from 'zod'
import { type NoticeRoom, noticePartName } from '~/features/events/model/part-rooms'
import * as m from '~/i18n/paraglide/messages'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { PROGRAMME_ROLES } from '../model/template-role'

export const PROGRAMME_CATEGORY = { key: 'programme', label: () => m.notification_category_programme() }

/** An assignment in a list: in its room, or its group's (« Confluence (GROUPE NORD) »). */
export function lineName(line: { assignmentName: string; room?: NoticeRoom | null; group?: string | null }): string {
  const name = noticePartName(line.assignmentName, line.room)
  return line.group == null ? name : m.email_programme_group_line({ name, group: formatGroupName(line.group) })
}

export const ASSIGNMENT_PAYLOAD = z.object({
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

export type AssignmentPayload = z.infer<typeof ASSIGNMENT_PAYLOAD>

export const batchKey = (payload: AssignmentPayload) => payload.batch ?? null

/** Where a list leads: the document its assignments are all in, its own event put aside; the board otherwise. */
export function listLink(payloads: AssignmentPayload[]): string {
  const [first, ...others] = payloads.map(payload => payload.link.split('?')[0])
  return first != null && others.every(link => link === first) ? first : '/board'
}

/** The event they are all of, which the e-mail names once; null when they are of several, each line naming its own. */
export function listEvent(payloads: AssignmentPayload[]): string | null {
  const [first, ...others] = payloads.map(payload => payload.eventName)
  return first != null && others.every(name => name === first) ? first : null
}

/** One assignment under the bell: what it is, when, at which meeting. */
export const assignmentLine = (payload: AssignmentPayload) =>
  m.inbox_assignment_line({ assignment: lineName(payload), date: payload.eventDate, eventName: payload.eventName })

/** Several under the bell: each with its date; the meeting is not named. */
export const listItems = (items: { assignment: string; date: string }[]) =>
  items.map(item => m.inbox_list_item(item)).join(' · ')

export const listLines = (payloads: AssignmentPayload[]) =>
  payloads.map((payload, index) => ({
    id: String(index),
    assignment: lineName(payload),
    date:
      listEvent(payloads) == null
        ? m.email_programme_list_line({ eventName: payload.eventName, date: payload.eventDate })
        : payload.eventDate,
  }))
