import type { Absence, Event, Item } from '~/database/generated/client'
import { DUTY_HELD_FOR, DUTY_HOLDER_SELECT } from '~/features/events/model/duty-holder'
import { partReaderLabel, partSpeakerLabel } from '~/features/events/model/part-labels'
import { PartPresetKey } from '~/features/events/model/part-preset.type'
import { partPresetReaderLabel, partPresetSpeakerLabel } from '~/features/events/model/part-preset-defaults'
import { heldBy } from '~/features/events/model/part-rooms'
import { VISIBLE_ITEM } from '~/features/events/model/visibility'
import { absencesOf } from '~/features/events/server/absences.queries'
import { type AudienceEvent, audienceEventsOf } from '~/features/events/server/audience-feed.queries'
import { eventViewer } from '~/features/events/server/event-visibility.server'
import {
  asEventPart,
  asEventServicePart,
  PART_ITEMS,
  PART_ITEMS_BY_DATE,
  SERVICE_ITEMS,
} from '~/features/events/server/item-projection.server'
import { ITEM_ROOMS, PART_HELD_BY } from '~/features/events/server/item-rooms.queries'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { TransactionClient } from '~/shared/infra/db.server'
import { formatDateForInput, formatEventDate } from '~/shared/utils/event-time'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { sanitizeText } from '~/shared/utils/sanitize-text'

export type PersonalCalendarItem = {
  uid: string
  kind: 'programme-part' | 'programme-part-assistant' | 'programme-service-role' | 'day-off' | 'audience-event'
  summary: string
  description: string
  start: Date
  end: Date
  allDay: boolean
  updatedAt: Date
}

/** A day as a « date » question stores it. */
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/

type PartWithEvent = Pick<
  Item,
  'id' | 'name' | 'section' | 'topic' | 'note' | 'assistantId' | 'speakerLabel' | 'readerLabel' | 'updatedAt'
> & {
  event: Event
  /** Its kind, which names its slots when it has one. */
  preset: { key: string; speakerLabel: string | null; readerLabel: string | null } | null
}
/** `group`: the reader's, when the duty is the group's. */
type ServicePartWithEvent = Pick<Item, 'id' | 'name' | 'note' | 'updatedAt'> & { event: Event; group: string | null }

/**
 * A person's assignments, days off and the private events they are in the audience of. `userId` is a UserAccount id. Event parts and service roles are member-bound (assigneeId/assistantId), and so are
 * absences when the account has a record (by the account otherwise), so we resolve the linked member id internally.
 */
export async function getPersonalAssignments(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  since: Date,
): Promise<PersonalCalendarItem[]> {
  const account = await db.userAccount.findUnique({
    where: { id_congregationId: { id: userId, congregationId } },
    select: { memberId: true },
  })
  const memberId = account?.memberId ?? null
  // Whole days are read as days in the congregation's zone.
  const congregation = await db.congregation.findUnique({ where: { id: congregationId }, select: { timezone: true } })
  const when = eventSpan(congregation?.timezone ?? 'Europe/Paris')

  // One query at a time: the transaction client runs one query at a time.
  const parts =
    memberId != null
      ? await db.item.findMany({
          where: {
            ...PART_ITEMS,
            // Drafts stay off the publisher's calendar and ICS feed.
            ...VISIBLE_ITEM,
            // Found by the room that holds them (parallel rooms): their slot is that room's.
            ...PART_HELD_BY(memberId),
            event: { startDate: { gte: since } },
          },
          include: {
            ...ITEM_ROOMS,
            event: true,
            preset: { select: { key: true, speakerLabel: true, readerLabel: true } },
          },
          // In the programme's order: two parts at the same time list as the programme lists them, not as the plan
          // happens to return them.
          orderBy: PART_ITEMS_BY_DATE,
        })
      : []
  const serviceParts =
    memberId != null
      ? await db.item.findMany({
          where: {
            ...SERVICE_ITEMS,
            ...VISIBLE_ITEM,
            // Theirs, or their group's.
            ...DUTY_HELD_FOR(memberId),
            event: { startDate: { gte: since } },
          },
          include: { event: true, assigneeGroup: DUTY_HOLDER_SELECT.assigneeGroup },
        })
      : []
  const daysOff = await db.absence.findMany({
    where: { congregationId, ...absencesOf({ accountId: userId, memberId }), startDate: { gte: since } },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  })
  const audienceEvents = await ownAudienceEvents(db, { id: userId, memberId, congregationId }, since)

  return [
    ...parts.map(p => partAssignmentToItem(asEventPart(heldBy(p, memberId ?? userId)), memberId ?? userId, when)),
    ...serviceParts.map(s =>
      servicePartAssignmentToItem({ ...asEventServicePart(s), group: s.assigneeGroup?.name ?? null }, when),
    ),
    ...daysOff.map(dayOffToItem),
    ...audienceEvents.map(event => audienceEventToItem(event, when)),
  ]
}

/** The private events of the reader's audiences, read as anyone whatever their rights: their own, not every one. */
async function ownAudienceEvents(
  db: TransactionClient,
  account: { id: number; memberId: number | null; congregationId: number },
  since: Date,
): Promise<AudienceEvent[]> {
  const viewer = await eventViewer(db, { can: () => false, account })
  return viewer.prepares ? [] : audienceEventsOf(db, viewer, account.congregationId, since)
}

/** A private event of the reader's audiences: its name, its hours, and the answers its documents show. */
function audienceEventToItem(event: AudienceEvent, when: EventSpan): PersonalCalendarItem {
  return {
    uid: `audience-event-${event.id}`,
    kind: 'audience-event',
    summary: sanitizeText(event.name),
    description: event.answers
      .flatMap(answer => answerText(answer).map(value => m.calendar_feed_answer({ label: answer.label, value })))
      .join('\n'),
    ...when(event),
    updatedAt: event.updatedAt,
  }
}

/** An answer as the board writes it: a person by name, a day in words, anything else as typed, its lines on one. */
function answerText(answer: AudienceEvent['answers'][number]): string[] {
  if (answer.type === 'person') {
    if (answer.member == null) return []
    return [
      answer.member.anonymizedAt != null ? m.board_read_status_anonymized_user() : formatPersonName(answer.member),
    ]
  }
  const value = answer.value.trim()
  if (answer.type === 'date' && LOCAL_DAY.test(value)) {
    // Noon UTC names the same day in every zone.
    const noon = new Date(`${value}T12:00:00Z`)
    return [
      formatEventDate(noon, 'UTC', getLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    ]
  }
  return value === ''
    ? []
    : [
        value
          .split('\n')
          .map(line => sanitizeText(line.trim()))
          .filter(Boolean)
          .join(' / '),
      ]
}

// A title's words, the most telling first: a calendar on a phone cuts it short. One rule for every kind of event, since
// nothing tells a meeting from a cleaning week. A part: the slot the person holds, as the part names it, then what it is
// (its subject, otherwise its name); the day says which meeting. A duty: its name, then the event; the event alone when
// the reader's group holds it.
function title(words: (string | null | undefined)[]): string {
  return words
    .map(word => word?.trim())
    .filter(Boolean)
    .filter((word, index, all) => all.indexOf(word) === index)
    .join(' · ')
}

/**
 * What the part calls the slot the person holds: its kind's name when it has a kind (even blank, as everywhere a part is
 * read), its own otherwise, the default when neither names it. None for a prayer: its « Frère » is no role.
 */
function slotName(part: PartWithEvent, isAssistant: boolean): string | null {
  if (isAssistant) {
    return partReaderLabel({
      speakerLabel: null,
      readerLabel: part.preset ? partPresetReaderLabel(part.preset) : part.readerLabel,
    })
  }
  if (part.preset?.key === PartPresetKey.Prayer) return null
  return partSpeakerLabel({
    speakerLabel: part.preset ? partPresetSpeakerLabel(part.preset) : part.speakerLabel,
    readerLabel: null,
  })
}

function partAssignmentToItem(assignment: PartWithEvent, userId: number, when: EventSpan): PersonalCalendarItem {
  const isAssistant = assignment.assistantId === userId
  const descriptionLines = [[assignment.event.name, assignment.section].filter(Boolean).join(' — ')]
  if (assignment.note) descriptionLines.push(m.calendar_feed_part_note({ note: assignment.note }))

  return {
    uid: `programme-part-${isAssistant ? 'assistant' : 'assignee'}-${assignment.id}`,
    kind: isAssistant ? 'programme-part-assistant' : 'programme-part',
    summary: title([
      slotName(assignment, isAssistant),
      assignment.topic.trim() || assignment.name.trim() || assignment.event.name,
    ]),
    description: descriptionLines.join('\n'),
    ...when(assignment.event),
    updatedAt: assignment.updatedAt,
  }
}

function servicePartAssignmentToItem(assignment: ServicePartWithEvent, when: EventSpan): PersonalCalendarItem {
  // A duty the reader's group holds is the group's event: the event alone, the duty's name (a place, « Groupe chargé »)
  // with the group in the notes.
  const byGroup = assignment.group != null
  const descriptionLines: string[] = []
  if (byGroup) {
    if (assignment.name.trim()) descriptionLines.push(assignment.name.trim())
    descriptionLines.push(m.assignment_your_group({ group: formatGroupName(assignment.group ?? '') }))
  }
  if (assignment.note) descriptionLines.push(m.calendar_feed_part_note({ note: assignment.note }))

  return {
    uid: `programme-service-role-${assignment.id}`,
    kind: 'programme-service-role',
    summary: byGroup ? title([assignment.event.name]) : title([assignment.name, assignment.event.name]),
    description: descriptionLines.join('\n'),
    ...when(assignment.event),
    updatedAt: assignment.updatedAt,
  }
}

type EventSpan = (
  event: Pick<Event, 'startDate' | 'endDate' | 'allDay'>,
) => Pick<PersonalCalendarItem, 'start' | 'end' | 'allDay'>

/**
 * An assignment's span in the calendar: its event's hours, or for an event of whole days its days, all day. The
 * calendar writes an all-day date from its UTC day, so each day is handed over at UTC midnight, the end the day after
 * the last.
 */
function eventSpan(timeZone: string): EventSpan {
  return event => {
    if (!event.allDay) return { start: event.startDate, end: event.endDate, allDay: false }
    const first = new Date(`${formatDateForInput(event.startDate, timeZone)}T00:00:00Z`)
    const last = new Date(`${formatDateForInput(event.endDate ?? event.startDate, timeZone)}T00:00:00Z`)
    return { start: first, end: new Date(last.getTime() + 86_400_000), allDay: true }
  }
}

function dayOffToItem(absence: Absence): PersonalCalendarItem {
  return {
    // Prefixed so it stays unique among the feed's items. Not `day-off-`: that prefix carried a day-off event's id, and a
    // subscribed calendar may still hold such an entry (it is replaced once, on its next sync).
    uid: `absence-${absence.id}`,
    kind: 'day-off',
    summary: m.calendar_feed_day_off_summary(),
    description: '',
    start: absence.startDate,
    end: addOneDay(absence.endDate),
    allDay: true,
    // Absences are never edited, so their declaration is their last change.
    updatedAt: absence.createdAt,
  }
}

function addOneDay(date: Date): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + 1)
  return next
}
