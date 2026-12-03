import { isSameRoom, itemsPerRoom } from '~/features/events/model/part-rooms'
import {
  type CadenceEntry,
  type CadenceHelperResult,
  cadenceStatusOf,
  latestDate,
  normalize,
  type PartSlot,
  PROGRAMME_SCHEDULE_SELECT,
} from '~/features/events/server/cadence-shared.server'
import { type EventViewer, seenBy } from '~/features/events/server/event-visibility.server'
import { PART_ITEMS, PART_TIE_BREAK } from '~/features/events/server/item-projection.server'
import { ITEM_ROOMS } from '~/features/events/server/item-rooms.queries'
import type { TransactionClient } from '~/shared/infra/db.server'
import { formatPersonName } from '~/shared/utils/format-person-name'

export type { CadenceEntry }

type Options = {
  userId: number
  event: { templateId: number | null; id: number; startDate: Date }
  congregationId: number
  /** Whoever is choosing: the events they may not see are no turn of anyone's (D35). */
  viewer: EventViewer
  partName: string
  // Section is part of the anchor so identically-named parts in different
  // sections of the same template (e.g. two "Bible reading" slots) don't
  // collide into the same cadence.
  partSection: string
  slot: PartSlot
  /** The room being assigned: a dot names that room's person on each meeting (matched by name, the main by key). */
  room?: { key: string | null; name: string | null } | null
  pastCount: number
  futureCount: number
}

// Fetches the last `pastCount` past instances and the next `futureCount`
// planned future instances of the same recurring event (anchored on
// Event.templateId) that carry a part assignment matching `partName +
// partSection`. Each entry reports whether `userId` was on the assignment.
// Also reports `hasHistory`: whether the user was ever on the matching slot
// on any past event of the same template — used to distinguish first-timers
// from overdue candidates who did the slot before the visible window.
// An event without a template (only old imports leave one) short-circuits — there is no recurrence to display.
// Freeform events have a template of their own, the freeform one.
export async function listUserCadence(
  db: TransactionClient,
  { userId, event, congregationId, viewer, partName, partSection, slot, room, pastCount, futureCount }: Options,
): Promise<CadenceHelperResult> {
  if (event.templateId == null) return { past: [], future: [], hasHistory: false, lastAssignedAt: null }

  const partsSelect = {
    where: PART_ITEMS,
    // The first matching part names the person: in the items' order, as the old relation returned its rows.
    orderBy: PART_TIE_BREAK,
    select: {
      id: true,
      name: true,
      section: true,
      assigneeId: true,
      assistantId: true,
      // Names are used for the dot tooltip so the picker can see "who did this
      // last time?" without leaving the sheet. Read only what formatPersonName
      // needs; RLS scopes the join to the same congregation.
      assignee: { select: { firstname: true, lastname: true } },
      assistant: { select: { firstname: true, lastname: true } },
      // Each room's people (parallel rooms): a part held in several rooms reads as one copy per room.
      rooms: {
        select: {
          ...ITEM_ROOMS.rooms.select,
          assignee: { select: { firstname: true, lastname: true } },
          assistant: { select: { firstname: true, lastname: true } },
        },
      },
    },
  } as const

  const commonWhere = { templateId: event.templateId, congregationId, ...seenBy(viewer) }
  const rowSelect = {
    id: true,
    startDate: true,
    status: true,
    ...PROGRAMME_SCHEDULE_SELECT,
    items: partsSelect,
  } as const

  const [pastRows, futureRows, historicalAssignments] = await Promise.all([
    db.event.findMany({
      where: { ...commonWhere, startDate: { lt: event.startDate } },
      orderBy: { startDate: 'desc' },
      take: pastCount,
      select: rowSelect,
    }),
    db.event.findMany({
      where: { ...commonWhere, startDate: { gt: event.startDate } },
      orderBy: { startDate: 'asc' },
      take: futureCount,
      select: rowSelect,
    }),
    // Aggregate over ALL past events (not just the visible window) to detect
    // "used to do this slot, hasn't recently" candidates. Filtered in JS to
    // reuse the same normalized-name/section comparison.
    db.item.findMany({
      where: {
        ...PART_ITEMS,
        event: { ...commonWhere, startDate: { lt: event.startDate } },
        // Held in one of its rooms (parallel rooms).
        rooms: { some: slot === 'assignee' ? { assigneeId: userId } : { assistantId: userId } },
      },
      select: { name: true, section: true, event: { select: { startDate: true } } },
    }),
  ])

  const targetName = normalize(partName)
  const targetSection = normalize(partSection)
  type PartRow = (typeof pastRows)[number]['items'][number]
  const isOnSlot =
    slot === 'assignee' ? (p: PartRow) => p.assigneeId === userId : (p: PartRow) => p.assistantId === userId
  const personOnSlot = (p: PartRow) => (slot === 'assignee' ? p.assignee : p.assistant)
  const toEntry = (row: (typeof pastRows)[number]): CadenceEntry => {
    const matches = itemsPerRoom(row.items).filter(
      p => normalize(p.name) === targetName && normalize(p.section) === targetSection,
    )
    // The person of the room being assigned, when that meeting held it; else the first room's.
    const inRoom = room == null ? [] : matches.filter(p => p.rooms?.[0] != null && isSameRoom(p.rooms[0].room, room))
    const person = [...inRoom, ...matches].map(personOnSlot).find(p => p != null)
    return {
      date: row.startDate.toISOString(),
      assigned: matches.some(isOnSlot),
      // Empty-string fallback on formatPersonName + `|| null` coerces the
      // both-names-blank Member case to null (no stray '—' fallback in the
      // tooltip). Only reached when we resolved a real Member row.
      personName: person ? formatPersonName(person, '') || null : null,
      status: cadenceStatusOf(row),
    }
  }

  const history = historicalAssignments.filter(
    a => normalize(a.name) === targetName && normalize(a.section) === targetSection,
  )

  return {
    // Prisma returned newest-first for past; reverse so the strip renders oldest → newest.
    past: pastRows.map(toEntry).reverse(),
    future: futureRows.map(toEntry),
    hasHistory: history.length > 0,
    lastAssignedAt: latestDate(history.map(a => a.event.startDate)),
  }
}
