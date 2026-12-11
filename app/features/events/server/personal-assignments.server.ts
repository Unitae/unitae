import type { Absence, Event } from '~/database/generated/client'
import { programmeLinkResolver } from '~/features/display-board/index.server'
import {
  dutyText,
  type PartWithEvent,
  partText,
  type ServicePartWithEvent,
} from '~/features/events/model/calendar-feed-text'
import { DUTY_HELD_FOR, DUTY_HOLDER_SELECT } from '~/features/events/model/duty-holder'
import { roomLabel } from '~/features/events/model/part-places'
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
  /** The programme it sits in, as a full address: assignments only, when the reader passed a base address. */
  link?: string
}

/** A day as a « date » question stores it. */
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/

const PERSON = { select: { firstname: true, lastname: true, anonymizedAt: true } } as const
const EXTERNAL_SPEAKER = { select: { name: true } } as const

/** The programme an assignment sits in, as a full address: none when the reader passed no base address. */
type ProgrammeLink = (event: Pick<Event, 'id' | 'templateId'>) => Promise<string | null>

export type PersonalAssignmentsOptions = {
  /** The congregation's address (CongregationInfo.baseUrl): each assignment then links to its programme. */
  baseUrl?: string
}

/**
 * A person's assignments, days off and the private events they are in the audience of. `userId` is a UserAccount id. Event parts and service roles are member-bound (assigneeId/assistantId), and so are
 * absences when the account has a record (by the account otherwise), so we resolve the linked member id internally.
 */
export async function getPersonalAssignments(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  since: Date,
  options: PersonalAssignmentsOptions = {},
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
            // The people of each room, to name who the person does the part with.
            rooms: {
              select: {
                ...ITEM_ROOMS.rooms.select,
                assignee: PERSON,
                assistant: PERSON,
                externalSpeaker: EXTERNAL_SPEAKER,
              },
            },
            assignee: PERSON,
            assistant: PERSON,
            externalSpeaker: EXTERNAL_SPEAKER,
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

  const link = programmeLinks(db, congregationId, options.baseUrl)
  const who = memberId ?? userId
  const items: PersonalCalendarItem[] = []
  // One event after the other: the transaction runs one query at a time.
  for (const p of parts) {
    const part = { ...asEventPart(heldBy(p, who)), room: heldRoom(p.rooms, who) }
    const programme = await link(part.event)
    items.push({ ...partAssignmentToItem(part, who, when, programme), ...(programme && { link: programme }) })
  }
  for (const s of serviceParts) {
    const duty = { ...asEventServicePart(s), group: s.assigneeGroup?.name ?? null }
    const programme = await link(duty.event)
    items.push({ ...servicePartAssignmentToItem(duty, when, programme), ...(programme && { link: programme }) })
  }
  return [...items, ...daysOff.map(dayOffToItem), ...audienceEvents.map(event => audienceEventToItem(event, when))]
}

/** Each event's programme on the board, read once per event: its assignments share it. */
function programmeLinks(db: TransactionClient, congregationId: number, baseUrl: string | undefined): ProgrammeLink {
  if (baseUrl == null) return () => Promise.resolve(null)
  const resolve = programmeLinkResolver(db, congregationId)
  const byEvent = new Map<number, Promise<string>>()
  return event => {
    let path = byEvent.get(event.id)
    if (path == null) {
      path = resolve({ id: event.id, templateId: event.templateId })
      byEvent.set(event.id, path)
    }
    return path.then(found => `${baseUrl}${found}`)
  }
}

/** The room that holds the person, named as the page names it, when the part runs in several rooms. */
function heldRoom(
  rows: { assigneeId: number | null; assistantId: number | null; room: { name: string | null; key: string | null } }[],
  who: number,
): string | null {
  if (rows.length < 2) return null
  const row = rows.find(each => each.assigneeId === who || each.assistantId === who)
  return row == null ? null : roomLabel({ name: row.room.name, isMain: row.room.key === 'main' })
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

function partAssignmentToItem(
  assignment: PartWithEvent,
  userId: number,
  when: EventSpan,
  link: string | null,
): PersonalCalendarItem {
  const isAssistant = assignment.assistantId === userId
  return {
    uid: `programme-part-${isAssistant ? 'assistant' : 'assignee'}-${assignment.id}`,
    kind: isAssistant ? 'programme-part-assistant' : 'programme-part',
    ...partText(assignment, isAssistant, link),
    ...when(assignment.event),
    updatedAt: assignment.updatedAt,
  }
}

function servicePartAssignmentToItem(
  assignment: ServicePartWithEvent,
  when: EventSpan,
  link: string | null,
): PersonalCalendarItem {
  return {
    uid: `programme-service-role-${assignment.id}`,
    kind: 'programme-service-role',
    ...dutyText(assignment, link),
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
