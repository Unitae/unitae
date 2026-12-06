import {
  type CadenceEntry,
  type CadenceHelperResult,
  cadenceOfSchedules,
  latestDate,
  normalize,
} from '~/features/events/server/cadence-shared.server'
import { type EventViewer, seenBy } from '~/features/events/server/event-visibility.server'
import { SERVICE_ITEMS, SERVICE_TIE_BREAK } from '~/features/events/server/item-projection.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { formatPersonName } from '~/shared/utils/format-person-name'

export type { CadenceEntry }

type Options = {
  userId: number
  event: { templateId: number | null; id: number; startDate: Date }
  congregationId: number
  /** Whoever is choosing: the events they may not see are no turn of anyone's (D35). */
  viewer: EventViewer
  // Matches on the historical service-role assignment's `name`. Diacritic-
  // insensitive and whitespace/case-tolerant so trivial drift doesn't split a
  // single service role into two disjoint cadences.
  servicePartName: string
  pastCount: number
  futureCount: number
}

// Sibling of listUserCadence for service-role assignments. Same event-side
// query pattern (anchored on Event.templateId) but reads the event's
// service items (SERVICE_ITEMS) instead of its parts. Service
// assignments have a single slot (assigneeId) and no section, so the anchor
// and the participant check are both simpler. `hasHistory` reports whether
// the user was ever on the matching service role at any past event of the
// same template — used to tell first-timers from overdue candidates.
export async function listUserServiceCadence(
  db: TransactionClient,
  { userId, event, congregationId, viewer, servicePartName, pastCount, futureCount }: Options,
): Promise<CadenceHelperResult> {
  if (event.templateId == null) return { past: [], future: [], hasHistory: false, lastAssignedAt: null }

  const servicesSelect = {
    where: SERVICE_ITEMS,
    // The first matching duty names the person: in the items' order, as the old relation returned its rows.
    orderBy: SERVICE_TIE_BREAK,
    select: {
      name: true,
      assigneeId: true,
      // Names feed the dot tooltip so the picker can see "who did this last
      // time?" without leaving the sheet. RLS scopes the join to the same
      // congregation.
      assignee: { select: { firstname: true, lastname: true } },
    },
  } as const

  const commonWhere = { templateId: event.templateId, congregationId, ...seenBy(viewer) }
  const rowSelect = {
    id: true,
    startDate: true,
    schedules: { select: { status: true } },
    items: servicesSelect,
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
    db.item.findMany({
      where: { ...SERVICE_ITEMS, event: { ...commonWhere, startDate: { lt: event.startDate } }, assigneeId: userId },
      select: { name: true, event: { select: { startDate: true } } },
    }),
  ])

  const targetName = normalize(servicePartName)
  const toEntry = (row: (typeof pastRows)[number]): CadenceEntry => {
    const matches = row.items.filter(s => normalize(s.name) === targetName)
    const person = matches.map(s => s.assignee).find(p => p != null)
    return {
      date: row.startDate.toISOString(),
      assigned: matches.some(s => s.assigneeId === userId),
      // Empty-string fallback on formatPersonName + `|| null` coerces the
      // both-names-blank Member case to null (no stray '—' in the tooltip).
      personName: person ? formatPersonName(person, '') || null : null,
      status: cadenceOfSchedules(row.schedules),
    }
  }

  const history = historicalAssignments.filter(a => normalize(a.name) === targetName)

  return {
    // Prisma returned newest-first for past; reverse so the strip renders oldest → newest.
    past: pastRows.map(toEntry).reverse(),
    future: futureRows.map(toEntry),
    hasHistory: history.length > 0,
    lastAssignedAt: latestDate(history.map(a => a.event.startDate)),
  }
}
