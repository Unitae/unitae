import { isDutyHeld } from '~/features/events/model/duty-holder'
import { isAwaitingProgramme, programmeTemplate } from '~/features/events/model/empty-meetings'
import type { ScheduleHolder } from '~/features/events/model/programme-list.type'
import { type EventViewer, seenBy } from '~/features/events/server/event-visibility.server'
import { TEMPLATE_PROGRAMME_COUNT } from '~/features/events/server/give-programme.server'
import { ITEM_KIND, SCHEDULED_ITEMS, splitItems } from '~/features/events/server/item-projection.server'
import { isMidweekEvent } from '~/features/events/server/workbook-planning.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { programmeCountsOf } from './template-item-reads.server'

/** How many slots a programme has, how many have someone, and how many are flagged as falling in an absence. */
export interface SlotCounts {
  total: number
  filled: number
  flagged: number
}

export interface ProgrammeListItem {
  id: number
  name: string
  startDate: Date
  endDate: Date
  /** Whole days: no hours, shown as a range. */
  allDay: boolean
  /** Who may act on it follows its template. */
  templateId: number | null
  kind: { name: string; color: string } | null
  parts: SlotCounts
  services: SlotCounts
  /** A meeting with no programme yet (see isAwaitingProgramme): never a draft to publish. */
  awaitingProgramme: boolean
  /** A midweek meeting: the same detection as the planning page (isMidweekEvent). */
  midweek: boolean
  /** Its type proposes the workbook on creation (EventTemplate.proposesWorkbook). */
  proposesWorkbook: boolean
}

function counts(slots: { filled: boolean; hasConflict: boolean }[]): SlotCounts {
  return {
    total: slots.length,
    filled: slots.filter(slot => slot.filled).length,
    flagged: slots.filter(slot => slot.hasConflict).length,
  }
}

/**
 * The events touching [from, to] that the reader may see (seenBy), soonest first, whatever their schedules' state.
 * Each carries the
 * counts the list shows, never its slots: a part is filled when its main slot has a person or an external speaker, as
 * the programme's page counts it, and a part held in several rooms is a slot in each.
 */
export async function listProgrammes(
  db: TransactionClient,
  { congregationId, from, to, viewer }: { congregationId: number; from: Date; to: Date; viewer: EventViewer },
): Promise<ProgrammeListItem[]> {
  const rows = await db.event.findMany({
    where: { congregationId, startDate: { lte: to }, endDate: { gte: from }, ...seenBy(viewer) },
    select: {
      id: true,
      name: true,
      startDate: true,
      endDate: true,
      allDay: true,
      templateId: true,
      template: {
        select: {
          name: true,
          color: true,
          key: true,
          attendanceKind: true,
          proposesWorkbook: true,
          ...TEMPLATE_PROGRAMME_COUNT,
        },
      },
      items: {
        where: SCHEDULED_ITEMS,
        select: {
          ...ITEM_KIND,
          assigneeId: true,
          assigneeGroupId: true,
          assigneeText: true,
          externalSpeakerId: true,
          hasConflict: true,
          // A part's rooms (parallel rooms): a part held in several rooms is a slot in each.
          rooms: { select: { assigneeId: true, externalSpeakerId: true, hasConflict: true } },
        },
      },
    },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  })
  return rows.map(({ template, items, ...row }) => {
    const { parts: eventParts, services: eventServiceParts } = splitItems(items)
    return {
      ...row,
      kind: template && { name: template.name, color: template.color },
      midweek: isMidweekEvent({ template }),
      proposesWorkbook: template?.proposesWorkbook ?? false,
      awaitingProgramme: isAwaitingProgramme({
        parts: eventParts.length,
        services: eventServiceParts.length,
        template: programmeTemplate(programmeCountsOf(template)),
      }),
      parts: counts(
        eventParts.flatMap(part =>
          (part.rooms.length > 0 ? part.rooms : [part]).map(room => ({
            filled: room.assigneeId != null || room.externalSpeakerId != null,
            hasConflict: room.hasConflict,
          })),
        ),
      ),
      services: counts(
        eventServiceParts.map(service => ({ filled: isDutyHeld(service), hasConflict: service.hasConflict })),
      ),
    }
  })
}

/** A schedule of a listed meeting with its own slots, for the page to show only what the reader sees. */
export interface ScheduleSlots {
  id: number
  name: string | null
  kind: string
  status: string
  slots: SlotCounts
  /** Who holds its first slot (its first room's, for a part held in rooms), when held: its chip names the holder of a schedule with one slot. */
  holder: ScheduleHolder | null
  /** When the workbook's proposal was applied to it; null until then (Schedule.workbookFilledAt). */
  workbookFilledAt: Date | null
}

const NAMED = { select: { firstname: true, lastname: true } } as const

/** A slot's holder: a person (or an external speaker, by name), a group or a text. */
function holderOf(item: {
  assignee: { firstname: string; lastname: string } | null
  assigneeGroup: { name: string } | null
  assigneeText: string | null
  externalSpeaker: { name: string } | null
}): ScheduleHolder | null {
  if (item.assignee != null) return { person: item.assignee }
  if (item.assigneeGroup != null) return { group: item.assigneeGroup.name }
  if (item.assigneeText != null) return { text: item.assigneeText }
  return item.externalSpeaker == null ? null : { text: item.externalSpeaker.name }
}

/**
 * Each meeting's schedules with their own slots and the holder of their first, by event id (user, 2026-11-27: a draft
 * schedule the reader cannot see is not counted). Slots count as listProgrammes counts them: a part held in several
 * rooms is a slot in each.
 */
export async function scheduleSlotCounts(
  db: TransactionClient,
  eventIds: readonly number[],
  congregationId: number,
): Promise<Map<number, ScheduleSlots[]>> {
  const schedules = await db.schedule.findMany({
    where: { eventId: { in: [...eventIds] }, congregationId },
    select: {
      id: true,
      eventId: true,
      name: true,
      kind: true,
      status: true,
      workbookFilledAt: true,
      items: {
        select: {
          assigneeId: true,
          assigneeGroupId: true,
          assigneeText: true,
          externalSpeakerId: true,
          hasConflict: true,
          assignee: NAMED,
          assigneeGroup: { select: { name: true } },
          externalSpeaker: { select: { name: true } },
          // A programme part's people are on its room rows (the rooms contract), the item's own columns empty.
          rooms: {
            select: {
              assigneeId: true,
              externalSpeakerId: true,
              hasConflict: true,
              assignee: NAMED,
              externalSpeaker: { select: { name: true } },
            },
            orderBy: [{ room: { order: 'asc' } }, { id: 'asc' }],
          },
        },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
      },
    },
    orderBy: [{ order: 'asc' }, { id: 'asc' }],
  })
  const byEvent = new Map<number, ScheduleSlots[]>()
  for (const { eventId, items, ...schedule } of schedules) {
    // A part's rooms are its slots; a service has no rooms and is one, held by a person, a group or a text.
    const slots = items.flatMap(item =>
      item.rooms.length > 0
        ? item.rooms.map(room => ({
            filled: room.assigneeId != null || room.externalSpeakerId != null,
            hasConflict: room.hasConflict,
          }))
        : [{ filled: isDutyHeld(item) || item.externalSpeakerId != null, hasConflict: item.hasConflict }],
    )
    const first = items[0]
    const room = first?.rooms[0]
    const holder =
      first == null ? null : holderOf(room == null ? first : { ...room, assigneeGroup: null, assigneeText: null })
    byEvent.set(eventId, [...(byEvent.get(eventId) ?? []), { ...schedule, slots: counts(slots), holder }])
  }
  return byEvent
}

/**
 * The event types the list's « Types » filter offers: every one that is not private, and a private one only to
 * who may see some event of it (seenBy), so no private type is named to whoever cannot see it. The same whatever
 * the weeks loaded, so the filter stays as it was when the list loads more.
 */
export function listKindChoices(db: TransactionClient, congregationId: number, viewer: EventViewer) {
  return db.eventTemplate.findMany({
    where: { congregationId, OR: [{ restricted: false }, { events: { some: seenBy(viewer) } }] },
    select: { id: true, name: true, color: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  })
}

/** The listed events a repetition made: the list's repeat marker. Given events the reader was shown already. */
export async function repeatedEventIds(
  db: TransactionClient,
  eventIds: readonly number[],
  congregationId: number,
): Promise<Set<number>> {
  if (eventIds.length === 0) return new Set()
  const repeated = await db.event.findMany({
    where: { id: { in: [...eventIds] }, congregationId, recurrenceRuleId: { not: null } },
    select: { id: true },
  })
  return new Set(repeated.map(event => event.id))
}

/**
 * The groups each listed event is for, when it is for groups only: the calendar draws those at the same hours as
 * one block. An event for everyone, or for a role or a person too, is left out, as one whose groups are all gone
 * (private still). Given events the reader was shown already.
 */
export async function groupAudiences(
  db: TransactionClient,
  eventIds: readonly number[],
  congregationId: number,
): Promise<Map<number, string[]>> {
  if (eventIds.length === 0) return new Map()
  const events = await db.event.findMany({
    where: { id: { in: [...eventIds] }, congregationId, audience: { some: {}, every: { groupId: { not: null } } } },
    select: { id: true, audience: { select: { group: { select: { name: true } } }, orderBy: { id: 'asc' } } },
  })
  return new Map(events.map(event => [event.id, event.audience.flatMap(row => (row.group ? [row.group.name] : []))]))
}

/** Whether an event the reader may see exists at all: the empty list says which (no draft to tell apart). */
export async function congregationHasProgrammes(
  db: TransactionClient,
  congregationId: number,
  { viewer }: { viewer: EventViewer },
): Promise<boolean> {
  const one = await db.event.findFirst({
    where: { congregationId, ...seenBy(viewer) },
    select: { id: true },
  })
  return one != null
}
