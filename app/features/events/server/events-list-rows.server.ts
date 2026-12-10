import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import { listRow } from '~/features/events/model/programme-list-row'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { publishActionsFor, publishableScheduleIds } from '~/features/events/server/event-publishing.server'
import type { EventViewer } from '~/features/events/server/event-visibility.server'
import { listProgrammes, repeatedEventIds, scheduleSlotCounts } from '~/features/events/server/programme-list.queries'
import { changeableScheduleIds } from '~/features/events/server/schedule-changes.server'
import { answersForASchedule, scheduleRightsFor } from '~/features/events/server/schedule-rights.server'
import { listWorkbookWeekStarts } from '~/features/events/server/workbook.queries'
import { workbookWeekStartOf } from '~/features/events/server/workbook-planning.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'

export interface EventsListRows {
  /** The events the reader may open, soonest first, each as its row (listRow). */
  rows: ProgrammeRowData[]
  /** « Gérer », or a schedule template's responsible: may act on some draft, and add a schedule to an event. */
  actsOnSchedules: boolean
  /** The kinds whose own responsible the reader is. */
  kindIds: number[]
}

/**
 * The events touching [from, to] as the events list and the calendar show them to one reader, by the one path both
 * read: only the events they may see, each by its schedules' rules as its own page decides, its
 * schedules those they see, a draft event only for who may act on it (listRow).
 */
export async function eventsListRows(
  db: TransactionClient,
  {
    can,
    userId,
    congregationId,
    viewer,
    from,
    to,
    now,
    timezone,
  }: {
    can: (permission: Permission) => boolean
    userId: number
    congregationId: number
    viewer: EventViewer
    from: Date
    to: Date
    now: Date
    /** The congregation's time zone: a meeting's week is read in it. */
    timezone: string
  },
): Promise<EventsListRows> {
  const items = await listProgrammes(db, { congregationId, viewer, from, to })
  const ids = items.map(item => item.id)
  // One query for the weeks every kept workbook covers, whatever the rows: each row asks the set.
  const coveredWeeks = new Set(await listWorkbookWeekStarts(db))
  const { rightsOf, kindIds } = await scheduleRightsFor(db, can, userId, items, congregationId)
  // « Tout publier » / « Tout retirer » by the reader's schedules; an event holding none offers nothing.
  const actionsOf = await publishActionsFor(db, can, userId, items, congregationId)
  const slotsOf = await scheduleSlotCounts(db, ids, congregationId)
  const repeated = await repeatedEventIds(db, ids, congregationId)
  const publishable = await publishableScheduleIds(db, can, userId, ids, congregationId)
  const actsOnSchedules = can(Permission.CanManagePrograms) || (await answersForASchedule(db, userId, congregationId))
  // The workbook link opens « Modifier le planning »: only for the programmes the reader may change (one query).
  const programmeIds = [...slotsOf.values()]
    .flat()
    .flatMap(slot => (slot.kind === ScheduleKind.Programme ? [slot.id] : []))
  const changeable = await changeableScheduleIds(db, can, userId, programmeIds, congregationId)

  const rows = items.flatMap(item => {
    const rights = rightsOf.get(item.id)
    if (rights == null) throw new Error(`No rights for programme ${item.id}`)
    const row = listRow({
      event: {
        ...item,
        kind: item.kind && item.templateId != null ? { id: item.templateId, ...item.kind } : null,
        repeated: repeated.has(item.id),
        workbookCovered: coveredWeeks.has(workbookWeekStartOf(item.startDate, timezone)),
      },
      schedules: slotsOf.get(item.id) ?? [],
      rights: {
        ...rights,
        changesProgramme: (slotsOf.get(item.id) ?? []).some(
          slot => slot.kind === ScheduleKind.Programme && changeable.has(slot.id),
        ),
      },
      publishable,
      mayAddSchedule: actsOnSchedules,
      actions: {
        canRelease: actionsOf.get(item.id)?.canRelease === true,
        canUnrelease: actionsOf.get(item.id)?.canUnrelease === true,
      },
      now,
    })
    return row == null ? [] : [row]
  })
  return { rows, actsOnSchedules, kindIds }
}
