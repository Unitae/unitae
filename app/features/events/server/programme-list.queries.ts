import { isDutyHeld } from '~/features/events/model/duty-holder'
import { isAwaitingProgramme, programmeTemplate } from '~/features/events/model/empty-meetings'
import { VISIBLE_EVENT } from '~/features/events/model/visibility'
import { type EventViewer, seenBy } from '~/features/events/server/event-visibility.server'
import { TEMPLATE_PROGRAMME_COUNT } from '~/features/events/server/give-programme.server'
import { ITEM_KIND, SCHEDULED_ITEMS, splitItems } from '~/features/events/server/item-projection.server'
import type { TransactionClient } from '~/shared/infra/db.server'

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
  /** Whole days (D14): no hours, shown as a range. */
  allDay: boolean
  status: string
  /** Who may act on it follows its template. */
  templateId: number | null
  kind: { name: string; color: string } | null
  parts: SlotCounts
  services: SlotCounts
  /** A meeting with no programme yet (see isAwaitingProgramme): never a draft to publish. */
  awaitingProgramme: boolean
}

function counts(slots: { filled: boolean; hasConflict: boolean }[]): SlotCounts {
  return {
    total: slots.length,
    filled: slots.filter(slot => slot.filled).length,
    flagged: slots.filter(slot => slot.hasConflict).length,
  }
}

/**
 * The programmes touching [from, to] that the reader may see (seenBy), soonest first, drafts included: the page decides
 * who sees those. Each carries the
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
      status: true,
      templateId: true,
      template: { select: { name: true, color: true, key: true, ...TEMPLATE_PROGRAMME_COUNT } },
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
      awaitingProgramme: isAwaitingProgramme({
        parts: eventParts.length,
        services: eventServiceParts.length,
        template: programmeTemplate(template),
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

/** A schedule of a listed meeting with its own slots, for the page to count only what the reader sees. */
export interface ScheduleSlots {
  id: number
  kind: string
  status: string
  slots: SlotCounts
}

/**
 * Each meeting's schedules with their own slots, by event id (user, 2026-11-27: a draft schedule the reader cannot see
 * is not counted). Slots count as listProgrammes counts them: a part held in several rooms is a slot in each.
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
      kind: true,
      status: true,
      items: {
        select: {
          assigneeId: true,
          assigneeGroupId: true,
          assigneeText: true,
          externalSpeakerId: true,
          hasConflict: true,
          rooms: { select: { assigneeId: true, externalSpeakerId: true, hasConflict: true } },
        },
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
    byEvent.set(eventId, [...(byEvent.get(eventId) ?? []), { ...schedule, slots: counts(slots) }])
  }
  return byEvent
}

/** Whether a programme the reader may see exists at all, drafts counted only for a reader who may see them: the empty list says which. */
export async function congregationHasProgrammes(
  db: TransactionClient,
  congregationId: number,
  { withDrafts, viewer }: { withDrafts: boolean; viewer: EventViewer },
): Promise<boolean> {
  const one = await db.event.findFirst({
    where: { congregationId, ...(withDrafts ? {} : VISIBLE_EVENT), ...seenBy(viewer) },
    select: { id: true },
  })
  return one != null
}
