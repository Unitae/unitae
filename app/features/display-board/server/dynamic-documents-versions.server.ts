import {
  DynamicType,
  parseEventsListConfig,
  parseProgrammeConfig,
} from '~/features/display-board/model/dynamic-document.type'
import { parseTableConfig, parseWeekConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { eventsListVersion } from '~/features/display-board/server/events-list-document.server'
import { getOrganigramVersion } from '~/features/display-board/server/organigram-document.server'
import { chosenScheduleWhere } from '~/features/display-board/server/programme-schedules.server'
import { tableVersion } from '~/features/display-board/server/table-document.server'
import { weekAgendaVersion } from '~/features/display-board/server/week-agenda-document.server'
import { VISIBLE_ITEM } from '~/features/events'
import { type EventViewer, PART_ITEMS, SCHEDULED_ITEMS, seenBy, shownOnSchedules } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { startOfCurrentMonth } from './dynamic-documents-programme.server'
import { currentPioneerWhere } from './dynamic-documents-roster.server'

/**
 * Returns the latest modification date of the underlying data for change detection.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: handles many dynamic document types in a single function
export async function getContentVersion(
  db: TransactionClient,
  dynamicType: string,
  dynamicRef: string | null,
  congregationId: number,
  viewer: EventViewer,
  dynamicConfig?: unknown,
): Promise<Date | null> {
  if (dynamicType === DynamicType.Organigram) {
    return getOrganigramVersion(db, congregationId)
  }

  if (dynamicType === DynamicType.EventsList) {
    const config = parseEventsListConfig(dynamicConfig)
    return config == null ? null : eventsListVersion(db, congregationId, config, new Date(), viewer)
  }

  if (dynamicType === DynamicType.Table) {
    const config = parseTableConfig(dynamicConfig)
    return config == null ? null : tableVersion(db, congregationId, config, new Date(), viewer)
  }
  if (dynamicType === DynamicType.Week) {
    const config = parseWeekConfig(dynamicConfig)
    return config == null ? null : weekAgendaVersion(db, congregationId, config, new Date(), viewer)
  }

  // A member edit that changes what a group lists of the person (a name, joining or leaving, being one of its active
  // publishers) touches the group (touchGroupsListing, in the publishers feature), so the groups say when the sheet
  // changed: a member's own `updatedAt` also moves with a phone number. Deleting a group moves no remaining one.
  if (dynamicType === DynamicType.PublisherGroups) {
    const group = await db.publisherGroup.findFirst({
      where: { congregationId },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    })
    return group?.updatedAt ?? null
  }

  if (dynamicType === DynamicType.Pioneers) {
    // Version tracks both the stint (created/closed/edited) and the member (identity, lifecycle),
    // so the board re-renders when either side of the current roster changes.
    const rows = await db.pioneerEnrolment.findMany({
      where: await currentPioneerWhere(db, congregationId),
      select: { updatedAt: true, member: { select: { updatedAt: true } } },
    })
    return maxDate(...rows.flatMap(row => [row.updatedAt, row.member.updatedAt]))
  }

  if (dynamicType === DynamicType.Programme) {
    const config = parseProgrammeConfig(dynamicConfig)
    const fromDate = startOfCurrentMonth()

    if (config) {
      // Multi-template: check across all configured templates; a document choosing its schedules, across those
      // alone, its parts and services alike, so another schedule of its types moving doesn't read « mis à jour » (an
      // event or a chosen schedule still in draft does, as it did for any document).
      const templateIds = config.templates.map(t => t.templateId)
      const chosen = chosenScheduleWhere(config)
      const [event, assignment, schedule] = await Promise.all([
        db.event.findFirst({
          where: {
            congregationId,
            templateId: { in: templateIds },
            startDate: { gte: fromDate },
            ...shownOnSchedules(viewer),
            ...(chosen && { schedules: { some: chosen } }),
          },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
        db.item.findFirst({
          where: {
            ...(chosen ? SCHEDULED_ITEMS : PART_ITEMS),
            schedule: { ...VISIBLE_ITEM.schedule, ...chosen },
            congregationId,
            event: {
              templateId: { in: templateIds },
              startDate: { gte: fromDate },
              ...seenBy(viewer),
            },
          },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
        // A schedule published or withdrawn on its own touches no event any more.
        db.schedule.findFirst({
          where: {
            congregationId,
            event: { templateId: { in: templateIds }, startDate: { gte: fromDate }, ...seenBy(viewer) },
            ...chosen,
          },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
      ])
      return maxDate(event?.updatedAt, assignment?.updatedAt, schedule?.updatedAt)
    }

    // Legacy: single template via dynamicRef
    if (dynamicRef) {
      const [event, assignment, schedule] = await Promise.all([
        db.event.findFirst({
          where: {
            congregationId,
            template: { key: dynamicRef },
            startDate: { gte: fromDate },
            ...shownOnSchedules(viewer),
          },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
        db.item.findFirst({
          where: {
            ...PART_ITEMS,
            ...VISIBLE_ITEM,
            congregationId,
            event: {
              template: { key: dynamicRef },
              startDate: { gte: fromDate },
              ...seenBy(viewer),
            },
          },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
        db.schedule.findFirst({
          where: {
            congregationId,
            event: { template: { key: dynamicRef }, startDate: { gte: fromDate }, ...seenBy(viewer) },
          },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
      ])
      return maxDate(event?.updatedAt, assignment?.updatedAt, schedule?.updatedAt)
    }
  }

  return null
}

function maxDate(...dates: (Date | null | undefined)[]): Date | null {
  const valid = dates.filter((d): d is Date => d instanceof Date)
  if (valid.length === 0) return null
  return valid.reduce((max, d) => (d.getTime() > max.getTime() ? d : max))
}
