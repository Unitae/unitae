// Intentional cross-feature import: dashboard aggregates data from events and the board for the overview

import { getNextDaysOffs } from '~/features/absences/index.server'
import { listBoardItems, resolveProgrammeLink } from '~/features/display-board/index.server'
import { COUNTED_EVENT, itemsPerRoom, VISIBLE_ITEM } from '~/features/events'
import {
  type EventViewer,
  ITEM_ROOMS,
  ITEM_TIE_BREAK,
  PART_CONFLICT_OF,
  PART_ITEMS,
  PART_ITEMS_BY_DATE,
  publicItemId,
  SERVICE_ITEM_ORDER,
  SERVICE_ITEMS,
  SERVICE_ITEMS_BY_DATE,
  seenBy,
} from '~/features/events/index.server'
import { loanStatus } from '~/features/territories'
import { DASHBOARD_RECENT_ITEMS_LIMIT } from '~/shared/constants/pagination'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf, endOfDay } from '~/shared/utils/calendar-day'
import { dayStartIn } from '~/shared/utils/date.server'
import { EXTERNAL_SPEAKER_LABEL_SELECT } from '~/shared/utils/external-speaker-label'

/** The territories a member holds, with how close each is to its due day, counted in the congregation's days. */
export async function getUserTerritories(
  db: TransactionClient,
  userId: number,
  clock: { timeZone: string; now: Date },
) {
  const attributions = await db.attribution.findMany({
    where: {
      publisherId: userId,
      endDate: null,
      // Paused for a campaign: still held, but off the working list — its
      // frozen clock must not surface as an overdue urgent item.
      pausedAt: null,
    },
    select: {
      id: true,
      startDate: true,
      lateDate: true,
      territory: {
        select: {
          id: true,
          number: true,
          type: true,
        },
      },
    },
    orderBy: { lateDate: 'asc' },
  })

  // The days were entered at the server's midnight: handed out as the start of those days in the congregation's zone.
  return attributions.map(a => {
    const lateDate = dayStartIn(a.lateDate, clock.timeZone)
    return {
      ...a,
      startDate: dayStartIn(a.startDate, clock.timeZone),
      lateDate,
      status: loanStatus(lateDate, clock.now, clock.timeZone),
    }
  })
}

/**
 * The board's five latest documents and how many are unread, counted exactly as the board counts
 * them: a replaced PDF or a dynamic document whose data changed since the last read is unread again.
 */
export async function getBoardDocuments(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  viewer: EventViewer,
) {
  const { items, unreadCount } = await listBoardItems(db, { userId, congregationId, now: new Date(), viewer })
  const recent = [...items]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, DASHBOARD_RECENT_ITEMS_LIMIT)
    .map(item => ({
      kind: item.kind,
      id: item.id,
      title: item.title,
      createdAt: item.createdAt,
      alreadyViewed: !item.unread,
    }))
  return { recent, unread: unreadCount }
}

/**
 * The day two months after a `YYYY-MM-DD` day, clamped to the end of a shorter month
 * (31 December → 28 February).
 */
function dayTwoMonthsOn(day: string): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const firstOfTarget = new Date(Date.UTC(year, month - 1 + 2, 1))
  const lastOfTarget = new Date(Date.UTC(year, month - 1 + 3, 0)).getUTCDate()
  return `${firstOfTarget.toISOString().slice(0, 7)}-${String(Math.min(date, lastOfTarget)).padStart(2, '0')}`
}

/**
 * The next absences of the viewer, and whether to ask them to plan more: when none falls within two months. The two
 * months are the congregation's: the day two months on, in its zone, counts as within them through its last instant.
 */
export async function getUpcomingAbsences(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  timeZone: string,
  now: Date = new Date(),
) {
  const absences = await getNextDaysOffs(db, userId, congregationId, now)
  const upcoming = absences.slice(0, 3)

  const twoMonthsOn = endOfDay(dayTwoMonthsOn(dayOf(now, timeZone)), timeZone)
  const shouldNudge = absences.length === 0 || absences.every(a => a.startDate > twoMonthsOn)

  return { upcoming, shouldNudge }
}

export async function getConflictingAssignments(db: TransactionClient, userId: number) {
  const now = new Date()

  const partConflicts = await db.item.findMany({
    where: {
      ...PART_ITEMS,
      // Conflicts in a draft schedule are not urgent: it isn't public yet. They only surface via the events-list
      // amber badge for managers, and block the release step.
      ...VISIBLE_ITEM,
      // A conflict is its room's (parallel rooms): the room that holds me, flagged.
      ...PART_CONFLICT_OF(userId),
      event: { startDate: { gte: now } },
    },
    select: {
      id: true,
      name: true,
      event: { select: { startDate: true } },
    },
    // Several parts or services of one meeting can clash with the same absence: the first in the programme is named,
    // here and in the services query below.
    orderBy: PART_ITEMS_BY_DATE,
    take: 1,
  })
  const serviceConflicts = await db.item.findMany({
    where: {
      ...SERVICE_ITEMS,
      ...VISIBLE_ITEM,
      hasConflict: true,
      assigneeId: userId,
      event: { startDate: { gte: now } },
    },
    select: {
      id: true,
      name: true,
      event: { select: { startDate: true } },
    },
    orderBy: SERVICE_ITEMS_BY_DATE,
    take: 1,
  })

  // We surface the assignment's own name ("Discours public", "Son", …), not
  // the parent event's name ("Réunion de semaine" — repeats every week and
  // doesn't identify which part is actually clashing with the absence).
  const candidates = [
    ...partConflicts.map(c => ({
      kind: 'part' as const,
      id: publicItemId(c),
      name: c.name,
      eventStartDate: c.event.startDate,
    })),
    ...serviceConflicts.map(c => ({
      kind: 'service-role' as const,
      id: publicItemId(c),
      name: c.name,
      eventStartDate: c.event.startDate,
    })),
  ]

  candidates.sort((a, b) => a.eventStartDate.getTime() - b.eventStartDate.getTime())
  return candidates.at(0) ?? null
}

/** The next congregation meeting the viewer may see (seenBy): one counted apart may be for some only. */
export async function getNextMeeting(
  db: TransactionClient,
  userId: number,
  congregationId: number,
  viewer: EventViewer,
) {
  const now = new Date()

  const event = await db.event.findFirst({
    where: {
      startDate: { gte: now },
      // A congregation meeting (COUNTED_EVENT). Field service, a type lasting several days and an event without a type
      // are not: their assignments show in « Mes prochaines attributions », and the reminders of « À traiter » read
      // every event (getImminentAssignments).
      ...COUNTED_EVENT,
      // Publisher-facing dashboard: the events this reader may see; a meeting shows whatever its schedules' state.
      ...seenBy(viewer),
    },
    select: {
      id: true,
      // Feeds resolveProgrammeLink so the strip can deep-link imminent items
      // instead of pointing at a generic /board.
      templateId: true,
      name: true,
      startDate: true,
      endDate: true,
      allDay: true,
      template: { select: { name: true, color: true } },
    },
    orderBy: { startDate: 'asc' },
  })

  if (!event) return null

  // Its parts and services from items, each by its item id.
  const partItems = await db.item.findMany({
    where: { eventId: event.id, ...PART_ITEMS, ...VISIBLE_ITEM },
    select: {
      id: true,
      name: true,
      section: true,
      // Track, duration and conflict flag feed the programme overview card.
      track: true,
      trackOrder: true,
      durationMin: true,
      hasConflict: true,
      topic: true,
      order: true,
      speakerLabel: true,
      readerLabel: true,
      assignee: { select: { id: true, firstname: true, lastname: true } },
      assistant: { select: { id: true, firstname: true, lastname: true } },
      // A visiting speaker holds the part instead of a member: not an empty slot.
      externalSpeaker: { select: EXTERNAL_SPEAKER_LABEL_SELECT },
      // Each room's people (parallel rooms): a part held in several rooms reads as one line per room.
      rooms: {
        select: {
          ...ITEM_ROOMS.rooms.select,
          assignee: { select: { id: true, firstname: true, lastname: true } },
          assistant: { select: { id: true, firstname: true, lastname: true } },
          externalSpeaker: { select: EXTERNAL_SPEAKER_LABEL_SELECT },
        },
      },
    },
    // The old query's order, by position alone (never the track's, unlike PART_ITEM_ORDER), the item's id breaking a
    // tie it left to Postgres.
    orderBy: [{ order: 'asc' }, ...ITEM_TIE_BREAK],
  })
  const serviceItems = await db.item.findMany({
    where: { eventId: event.id, ...SERVICE_ITEMS, ...VISIBLE_ITEM },
    select: {
      id: true,
      name: true,
      assignee: { select: { id: true, firstname: true, lastname: true } },
    },
    orderBy: SERVICE_ITEM_ORDER,
  })
  const eventServiceParts = serviceItems

  // Tag each part with the viewer's role so the UI doesn't have to reverse-
  // engineer it: the card highlights the viewer's own parts. `null` means
  // "viewer has no role on this part".
  const eventParts = itemsPerRoom(partItems).map(({ rooms, ...p }) => ({
    ...p,
    viewerRole:
      p.assignee?.id === userId ? ('speaker' as const) : p.assistant?.id === userId ? ('reader' as const) : null,
  }))

  const userPartIds = new Set(eventParts.filter(p => p.viewerRole !== null).map(p => p.id))
  const userServicePartIds = new Set(eventServiceParts.filter(r => r.assignee?.id === userId).map(r => r.id))

  // Canonical board link for this meeting, shared with the assignment emails
  // and the upcoming-assignments card.
  const link = await resolveProgrammeLink(db, { id: event.id, templateId: event.templateId }, congregationId)

  return {
    ...event,
    eventParts,
    eventServiceParts,
    userPartIds: [...userPartIds],
    userServicePartIds: [...userServicePartIds],
    link,
  }
}
