import type { Absence, Event, EventPart, EventServicePart } from '~/database/generated/client'
import { DUTY_HELD_FOR, DUTY_HOLDER_SELECT } from '~/features/events/model/duty-holder'
import { heldBy } from '~/features/events/model/part-rooms'
import { VISIBLE_ITEM } from '~/features/events/model/visibility'
import { absencesOf } from '~/features/events/server/absences.queries'
import {
  asEventPart,
  asEventServicePart,
  ITEM_ORIGIN_INCLUDE,
  PART_ITEMS,
  PART_ITEMS_BY_DATE,
  SERVICE_ITEMS,
} from '~/features/events/server/item-projection.server'
import { ITEM_ROOMS, PART_HELD_BY } from '~/features/events/server/item-rooms.queries'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { formatDateForInput } from '~/shared/utils/event-time'
import { formatGroupName } from '~/shared/utils/format-group-name'

export type PersonalCalendarItem = {
  uid: string
  kind: 'programme-part' | 'programme-part-assistant' | 'programme-service-role' | 'day-off'
  summary: string
  description: string
  start: Date
  end: Date
  allDay: boolean
  updatedAt: Date
}

type PartWithEvent = EventPart & { event: Event }
/** `group`: the reader's, when the duty is the group's. */
type ServicePartWithEvent = EventServicePart & { event: Event; group: string | null }

/**
 * `userId` is a UserAccount id. Event parts and service roles are member-bound (assigneeId/assistantId), and so are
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

  const [parts, serviceParts, daysOff] = await Promise.all([
    memberId != null
      ? db.item.findMany({
          where: {
            ...PART_ITEMS,
            // Drafts stay off the publisher's calendar and ICS feed.
            ...VISIBLE_ITEM,
            // Found by the room that holds them (parallel rooms): their slot is that room's.
            ...PART_HELD_BY(memberId),
            event: { startDate: { gte: since } },
          },
          include: { ...ITEM_ORIGIN_INCLUDE, ...ITEM_ROOMS, event: true },
          // In the programme's order: two parts at the same time list as the programme lists them, not as the plan
          // happens to return them.
          orderBy: PART_ITEMS_BY_DATE,
        })
      : Promise.resolve([]),
    memberId != null
      ? db.item.findMany({
          where: {
            ...SERVICE_ITEMS,
            ...VISIBLE_ITEM,
            // Theirs, or their group's (D24).
            ...DUTY_HELD_FOR(memberId),
            event: { startDate: { gte: since } },
          },
          include: { ...ITEM_ORIGIN_INCLUDE, event: true, assigneeGroup: DUTY_HOLDER_SELECT.assigneeGroup },
        })
      : Promise.resolve([]),
    db.absence.findMany({
      where: { congregationId, ...absencesOf({ accountId: userId, memberId }), startDate: { gte: since } },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    }),
  ])

  return [
    ...parts.map(p => partAssignmentToItem(asEventPart(heldBy(p, memberId ?? userId)), memberId ?? userId, when)),
    ...serviceParts.map(s =>
      servicePartAssignmentToItem({ ...asEventServicePart(s), group: s.assigneeGroup?.name ?? null }, when),
    ),
    ...daysOff.map(dayOffToItem),
  ]
}

function partAssignmentToItem(assignment: PartWithEvent, userId: number, when: EventSpan): PersonalCalendarItem {
  const isAssistant = assignment.assistantId === userId
  const role = isAssistant ? m.calendar_feed_role_reader() : m.calendar_feed_role_speaker()
  const summaryParts = [assignment.event.name, assignment.name].filter(Boolean)

  const descriptionLines = [m.calendar_feed_part_description({ role, section: assignment.section || '—' })]
  if (assignment.topic) descriptionLines.push(m.calendar_feed_part_topic({ topic: assignment.topic }))
  if (assignment.note) descriptionLines.push(m.calendar_feed_part_note({ note: assignment.note }))

  return {
    uid: `programme-part-${isAssistant ? 'assistant' : 'assignee'}-${assignment.id}`,
    kind: isAssistant ? 'programme-part-assistant' : 'programme-part',
    summary: `${role} — ${summaryParts.join(' · ')}`,
    description: descriptionLines.join('\n'),
    ...when(assignment.event),
    updatedAt: assignment.updatedAt,
  }
}

function servicePartAssignmentToItem(assignment: ServicePartWithEvent, when: EventSpan): PersonalCalendarItem {
  const role = m.calendar_feed_role_service()
  const summaryParts = [assignment.event.name, assignment.name].filter(Boolean)

  const descriptionLines = [m.calendar_feed_part_description({ role, section: assignment.name || '—' })]
  if (assignment.group != null)
    descriptionLines.push(m.assignment_your_group({ group: formatGroupName(assignment.group) }))
  if (assignment.note) descriptionLines.push(m.calendar_feed_part_note({ note: assignment.note }))

  return {
    uid: `programme-service-role-${assignment.id}`,
    kind: 'programme-service-role',
    summary: `${role} — ${summaryParts.join(' · ')}`,
    description: descriptionLines.join('\n'),
    ...when(assignment.event),
    updatedAt: assignment.updatedAt,
  }
}

type EventSpan = (event: Event) => Pick<PersonalCalendarItem, 'start' | 'end' | 'allDay'>

/**
 * An assignment's span in the calendar: its event's hours, or for an event of whole days (D14) its days, all day. The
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
