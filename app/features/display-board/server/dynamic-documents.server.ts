import type { Prisma } from '~/database/generated/client'
import {
  type AvailableDynamicType,
  DynamicType,
  type ProgrammeDynamicConfig,
  parseEventsListConfig,
  parseProgrammeConfig,
} from '~/features/display-board/model/dynamic-document.type'
import { parseTableConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { parseWeekConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import {
  eventsListDocument,
  eventsListPreview,
  eventsListVersion,
} from '~/features/display-board/server/events-list-document.server'
import {
  fetchOrganigramDocument,
  getOrganigramPreview,
  getOrganigramVersion,
  hasOrganigram,
} from '~/features/display-board/server/organigram-document.server'
import {
  chosenScheduleWhere,
  keepChosenSchedules,
  kindsShowingProgramme,
} from '~/features/display-board/server/programme-schedules.server'
import { tableDocument, tablePreview, tableVersion } from '~/features/display-board/server/table-document.server'
import {
  type WeekAgendaReader,
  weekAgendaDocument,
  weekAgendaPreview,
  weekAgendaVersion,
} from '~/features/display-board/server/week-agenda-document.server'
// Cross-feature import via the events barrel (deep-importing another
// feature's model directly is forbidden by the boundaries lint rule).
import { DUTY_HOLDER_SELECT, itemsPerRoom, ScheduleStatus, VISIBLE_ITEM, withHolder } from '~/features/events'
import {
  asEventPart,
  asEventServicePart,
  type EventViewer,
  ITEM_KIND,
  ITEM_ROOMS,
  type LastWeekMeeting,
  listLastWeekAttendance,
  MIXED_ITEM_ORDER,
  PART_ITEMS,
  SCHEDULED_ITEMS,
  seenBy,
  shownOnSchedules,
  splitItems,
} from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { getBoolSetting } from '~/shared/domain/settings.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { CongregationSettingKey } from '~/shared/types/congregation-setting-key'
import { PublisherType } from '~/shared/types/publisher-type'
import { EXTERNAL_SPEAKER_LABEL_SELECT } from '~/shared/utils/external-speaker-label'
import { zonedNow } from '~/shared/utils/zoned-now'

// Section order on the board: auxiliaries (permanent + one-month) first, then the standing types.
const PIONEER_TYPE_RANK: Record<string, number> = {
  [PublisherType.PionnierAuxiliaires]: 0,
  [PublisherType.PionnierPermanant]: 1,
  [PublisherType.PionnierSpecial]: 2,
  [PublisherType.Missionnaire]: 3,
}

export type { AvailableDynamicType, ProgrammeDynamicConfig }
export { parseProgrammeConfig }

/** A meeting's services in their order; the id settles ties, such as rows an older version wrote at 0. */

export function startOfCurrentMonth(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), 1)
}

// The board shows who is a pioneer *right now*. That is the set of enrolment stints covering the
// current calendar month — start on or before it, and either ongoing (no end) or ending on or after
// it (endpoint-inclusive). This is the SQL translation of the canonical `coversMonth()` predicate in
// the publishers pioneer-enrolment model. This is the only correct
// source: it captures one-month auxiliaries (whose Member.type stays Normal) and, by construction,
// excludes future stints (start next month) and past ones (ended before this month). Pairs with a
// `member: { leftAt/inactiveAt/anonymizedAt: null }` filter at every call site. `now` is the
// congregation's wall clock (`zonedNow`): only its local fields are read.
function currentEnrolmentWhere(now: Date) {
  const month = now.getMonth()
  const year = now.getFullYear()
  return {
    AND: [
      { OR: [{ startYear: { lt: year } }, { startYear: year, startMonth: { lte: month } }] },
      { OR: [{ endMonth: null }, { endYear: { gt: year } }, { endYear: year, endMonth: { gte: month } }] },
    ],
  }
}

// A stint covers the current month, and its member is an active publisher (not left/inactive/scrubbed).
// The month is the congregation's, not the server's: at the turn of a month the list must agree
// with the month the auxiliaries' heading names, which the sheet reads in the same time zone.
async function currentPioneerWhere(db: TransactionClient, congregationId: number) {
  const { timezone } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { timezone: true },
  })
  return {
    congregationId,
    ...currentEnrolmentWhere(zonedNow(timezone)),
    member: { leftAt: null, inactiveAt: null, anonymizedAt: null },
  }
}

/**
 * Returns available dynamic document types for the congregation.
 * Programme is listed once (not per template) since the new config supports multi-template.
 */
export async function listAvailableDynamicTypes(
  db: TransactionClient,
  congregationId: number,
): Promise<AvailableDynamicType[]> {
  const existing = await db.boardDynamicDocumentSettings.findMany({
    where: { congregationId },
    select: { dynamicType: true, dynamicRef: true },
  })
  const existingKeys = new Set(existing.map(e => `${e.dynamicType}|${e.dynamicRef ?? ''}`))

  const isAlreadyAdded = (type: DynamicType, ref: string | null) => existingKeys.has(`${type}|${ref ?? ''}`)

  const available: AvailableDynamicType[] = []

  if (await hasOrganigram(db, congregationId)) {
    available.push({
      dynamicType: DynamicType.Organigram,
      dynamicRef: null,
      defaultTitle: 'Organigramme',
      alreadyAdded: isAlreadyAdded(DynamicType.Organigram, null),
    })
  }

  const groupCount = await db.publisherGroup.count({ where: { congregationId } })
  if (groupCount > 0) {
    available.push({
      dynamicType: DynamicType.PublisherGroups,
      dynamicRef: null,
      defaultTitle: m.board_dynamic_type_groups(),
      alreadyAdded: isAlreadyAdded(DynamicType.PublisherGroups, null),
    })
  }

  const pioneerCount = await db.pioneerEnrolment.count({ where: await currentPioneerWhere(db, congregationId) })
  if (pioneerCount > 0) {
    available.push({
      dynamicType: DynamicType.Pioneers,
      dynamicRef: null,
      defaultTitle: 'Pionniers',
      alreadyAdded: isAlreadyAdded(DynamicType.Pioneers, null),
    })
  }

  // Programme: always available (users can create multiple with different configs)
  const templateCount = await db.eventTemplate.count({ where: { congregationId } })
  if (templateCount > 0) {
    available.push({
      dynamicType: DynamicType.Programme,
      dynamicRef: null,
      defaultTitle: 'Programme',
      alreadyAdded: false,
    })
    // Several documents may list different kinds, so it is never « already added ».
    available.push({
      dynamicType: DynamicType.EventsList,
      dynamicRef: null,
      defaultTitle: m.board_dynamic_type_events_list(),
      alreadyAdded: false,
    })
    // Likewise a « Tableau » per type and schedule: several may be wanted.
    available.push({
      dynamicType: DynamicType.Table,
      dynamicRef: null,
      defaultTitle: m.board_dynamic_type_table(),
      alreadyAdded: false,
    })
    // And an « Agenda hebdomadaire » per type.
    available.push({
      dynamicType: DynamicType.Week,
      dynamicRef: null,
      defaultTitle: m.board_dynamic_type_week(),
      alreadyAdded: false,
    })
  }

  return available
}

/**
 * Returns the latest modification date of the underlying data for change detection.
 */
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

  if (dynamicType === DynamicType.PublisherGroups) {
    const [group, memberUser] = await Promise.all([
      db.publisherGroup.findFirst({
        where: { congregationId },
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true },
      }),
      db.member.findFirst({
        where: { congregationId, publisherGroupId: { not: null } },
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true },
      }),
    ])

    return maxDate(group?.updatedAt, memberUser?.updatedAt)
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
      // Multi-template: check across all configured templates; a document choosing its schedules (6c), across those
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
        // A schedule published or withdrawn on its own touches no event any more (plan §10, 5b).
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

/**
 * Returns a short preview string for a dynamic document card on the board index.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: handles many dynamic document types in a single function
export async function getDynamicPreview(
  db: TransactionClient,
  dynamicType: string,
  dynamicRef: string | null,
  congregationId: number,
  viewer: EventViewer,
  dynamicConfig?: unknown,
): Promise<string | null> {
  if (dynamicType === DynamicType.PublisherGroups) {
    const count = await db.publisherGroup.count({ where: { congregationId } })
    return count > 0 ? `${count} groupes` : null
  }

  if (dynamicType === DynamicType.Pioneers) {
    // No-overlap invariant → at most one covering stint per member, so this counts distinct pioneers.
    const count = await db.pioneerEnrolment.count({ where: await currentPioneerWhere(db, congregationId) })
    return count > 0 ? `${count} pionniers` : null
  }

  if (dynamicType === DynamicType.Programme) {
    const config = parseProgrammeConfig(dynamicConfig)

    // Build template filter
    const templateFilter = config
      ? { templateId: { in: config.templates.map(t => t.templateId) } }
      : dynamicRef
        ? { template: { key: dynamicRef } }
        : null

    if (!templateFilter) return null

    // A document choosing its schedules (6c) previews the next meeting it lists: one holding a published chosen one
    // with something in it.
    const chosen = config ? chosenScheduleWhere(config) : null
    const nextEvent = await db.event.findFirst({
      where: {
        congregationId,
        ...templateFilter,
        startDate: { gte: new Date() },
        ...shownOnSchedules(viewer),
        ...(chosen && {
          schedules: { some: { ...chosen, status: ScheduleStatus.Published, items: { some: {} } } },
        }),
      },
      orderBy: { startDate: 'asc' },
      select: { startDate: true },
    })

    if (nextEvent) {
      const formatted = nextEvent.startDate.toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' })
      return `Prochain : ${formatted}`
    }

    return null
  }

  if (dynamicType === DynamicType.Organigram) {
    return getOrganigramPreview(db, congregationId)
  }

  if (dynamicType === DynamicType.EventsList) {
    const config = parseEventsListConfig(dynamicConfig)
    return config == null ? null : eventsListPreview(db, congregationId, config, new Date(), viewer)
  }

  if (dynamicType === DynamicType.Table) {
    const config = parseTableConfig(dynamicConfig)
    return config == null ? null : tablePreview(db, congregationId, config, new Date(), viewer)
  }
  if (dynamicType === DynamicType.Week) {
    const config = parseWeekConfig(dynamicConfig)
    return config == null ? null : weekAgendaPreview(db, congregationId, config, new Date())
  }

  return null
}

export async function markDynamicDocumentViewed(
  db: TransactionClient,
  settingsId: number,
  userId: number,
): Promise<void> {
  await db.boardDynamicDocumentView.upsert({
    where: {
      settingsId_userId: { settingsId, userId },
    },
    create: { settingsId, userId, viewedAt: new Date() },
    update: { viewedAt: new Date() },
  })
}

const userSelect = { id: true, firstname: true, lastname: true, anonymizedAt: true } as const

/**
 * Fetches live data for a dynamic document. Dispatches by type.
 */
export async function getDynamicDocumentData(
  db: TransactionClient,
  dynamicType: string,
  dynamicRef: string | null,
  congregationId: number,
  viewer: EventViewer,
  options: {
    showServices?: boolean
    dynamicConfig?: unknown
    /** The « Agenda hebdomadaire » read on the screen, by its reader: their own group and what they may fill. */
    week?: WeekAgendaReader
    /** When the programme is read: last week, for its attendance line. */
    attendance?: { timeZone: string; now: Date }
  } = {},
) {
  if (dynamicType === DynamicType.Organigram) {
    return { type: DynamicType.Organigram, tree: await fetchOrganigramDocument(db, congregationId) } as const
  }

  if (dynamicType === DynamicType.EventsList) {
    const config = parseEventsListConfig(options.dynamicConfig)
    return config == null ? null : eventsListDocument(db, congregationId, config, new Date(), getLocale(), viewer)
  }

  if (dynamicType === DynamicType.Table) {
    const config = parseTableConfig(options.dynamicConfig)
    return config == null ? null : tableDocument(db, congregationId, config, new Date(), getLocale(), viewer)
  }
  if (dynamicType === DynamicType.Week) {
    const config = parseWeekConfig(options.dynamicConfig)
    const reader = options.week ?? { screen: false, groupId: null }
    return config == null ? null : weekAgendaDocument(db, congregationId, config, new Date(), viewer, reader)
  }

  if (dynamicType === DynamicType.PublisherGroups) {
    return {
      type: DynamicType.PublisherGroups,
      groups: await fetchPublisherGroups(db, congregationId),
    } as const
  }

  if (dynamicType === DynamicType.Pioneers) {
    return {
      type: DynamicType.Pioneers,
      pioneers: await fetchPioneers(db, congregationId),
    } as const
  }

  if (dynamicType === DynamicType.Programme) {
    const config = parseProgrammeConfig(options.dynamicConfig)

    if (config) {
      // Multi-template mode: fetch events for all configured templates
      const templateIds = config.templates.map(t => t.templateId)
      const anyServices = config.templates.some(t => t.services)
      // The schedules each type's settings choose.
      const events = await keepChosenSchedules(
        db,
        await fetchProgrammeByIds(db, congregationId, templateIds, anyServices, viewer),
        config,
        congregationId,
      )
      return {
        type: DynamicType.Programme,
        events,
        config,
        // The types whose programme it shows: a services document says nothing about attendance.
        attendance: await attendanceLine(db, congregationId, options.attendance, () =>
          kindsShowingProgramme(db, config, congregationId),
        ),
        // Legacy compat fields
        templateKey: null,
        showServices: anyServices,
      } as const
    }

    // Legacy: single template via dynamicRef
    if (dynamicRef) {
      const events = await fetchProgrammeByKey(db, congregationId, dynamicRef, options.showServices ?? false, viewer)
      return {
        type: DynamicType.Programme,
        events,
        config: null,
        attendance: await attendanceLine(db, congregationId, options.attendance, async () =>
          events.flatMap(event => (event.templateId == null ? [] : [event.templateId])),
        ),
        templateKey: dynamicRef,
        showServices: options.showServices ?? false,
      } as const
    }
  }

  return null
}

/**
 * Last week's attendance for the programme's line, when the congregation shows it there (off by default): the
 * meetings of the templates this document lists — a cleaning-duties document says nothing about attendance. Null when
 * the setting is off or none of them was counted, and the programme says nothing about attendance.
 */
async function attendanceLine(
  db: TransactionClient,
  congregationId: number,
  read: { timeZone: string; now: Date } | undefined,
  /** The types it lists, read only when the congregation shows the line (off by default). */
  templateIds: () => Promise<number[]>,
): Promise<LastWeekMeeting[] | null> {
  if (read == null) return null
  if (!(await getBoolSetting(db, CongregationSettingKey.ProgrammeShowsAttendance, congregationId))) return null
  const listed = new Set(await templateIds())
  const week = (await listLastWeekAttendance(db, { congregationId, ...read })).filter(
    meeting => meeting.templateId != null && listed.has(meeting.templateId),
  )
  return week.length > 0 ? week : null
}

function fetchPublisherGroups(db: TransactionClient, congregationId: number) {
  return db.publisherGroup.findMany({
    where: { congregationId },
    include: {
      responsible: { select: userSelect },
      deputy: { select: userSelect },
      members: {
        where: { leftAt: null, isPublisher: true, inactiveAt: null },
        select: userSelect,
        orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }],
      },
    },
    orderBy: { name: 'asc' },
  })
}

async function fetchPioneers(db: TransactionClient, congregationId: number) {
  // The stint's type is authoritative (a one-month auxiliary reads PionnierAuxiliaires here even
  // though Member.type is Normal). Ordering can't be done in SQL because section order follows the
  // custom PIONEER_TYPE_RANK (not the enum's own order), so we sort in JS by rank then name.
  const rows = await db.pioneerEnrolment.findMany({
    where: await currentPioneerWhere(db, congregationId),
    select: { type: true, member: { select: userSelect } },
  })
  return rows
    .map(row => ({ ...row.member, type: row.type }))
    .sort((a, b) => {
      const rank = (PIONEER_TYPE_RANK[a.type] ?? 99) - (PIONEER_TYPE_RANK[b.type] ?? 99)
      if (rank !== 0) return rank
      const last = (a.lastname ?? '').localeCompare(b.lastname ?? '')
      return last !== 0 ? last : (a.firstname ?? '').localeCompare(b.firstname ?? '')
    })
}

// A programme's parts, and its services when the document shows them, from items (plan T12): one list in the programme's
// order, then each kind read as before. The parts' order is the programme page's; services, with no track nor part id,
// fall back to their position then the tie-breaks (the old row's id, then the item's).
function programmeItems(withServices: boolean) {
  return {
    where: { ...(withServices ? SCHEDULED_ITEMS : PART_ITEMS), ...VISIBLE_ITEM },
    include: {
      ...ITEM_KIND,
      assignee: { select: userSelect },
      assistant: { select: userSelect },
      // A service's group (its text is a column): who holds it when nobody does (D13).
      assigneeGroup: DUTY_HOLDER_SELECT.assigneeGroup,
      externalSpeaker: { select: EXTERNAL_SPEAKER_LABEL_SELECT },
      // Each room's people (parallel rooms): a part with a row per room reads as one copy per room, as copies do.
      rooms: {
        select: {
          ...ITEM_ROOMS.rooms.select,
          assignee: { select: userSelect },
          assistant: { select: userSelect },
          externalSpeaker: { select: EXTERNAL_SPEAKER_LABEL_SELECT },
        },
      },
    },
    orderBy: MIXED_ITEM_ORDER,
  } satisfies Prisma.Event$itemsArgs
}

type ProgrammeItem = Prisma.ItemGetPayload<{ include: ReturnType<typeof programmeItems>['include'] }>

/** An event read with programmeItems, as it read with its parts and services: services only where they were asked for. */
function withProgramme<E extends { items: ProgrammeItem[] }>({ items, ...event }: E, withServices: boolean) {
  const { parts, services } = splitItems(items)
  return {
    ...event,
    // A part's room rows are how its rooms are read, not part of what the document shows.
    eventParts: itemsPerRoom(parts).map(({ rooms, ...part }) => asEventPart(part)),
    eventServiceParts: withServices
      ? services.map(({ rooms, ...service }) => ({ ...asEventServicePart(service), ...withHolder(service) }))
      : undefined,
  }
}

async function fetchProgrammeByIds(
  db: TransactionClient,
  congregationId: number,
  templateIds: number[],
  includeServices: boolean,
  viewer: EventViewer,
) {
  const fromDate = startOfCurrentMonth()

  const events = await db.event.findMany({
    where: {
      congregationId,
      templateId: { in: templateIds },
      startDate: { gte: fromDate },
      ...shownOnSchedules(viewer),
    },
    include: { template: true, items: programmeItems(includeServices) },
    orderBy: { startDate: 'asc' },
  })
  return events.map(event => withProgramme(event, includeServices))
}

async function fetchProgrammeByKey(
  db: TransactionClient,
  congregationId: number,
  templateKey: string,
  showServices: boolean,
  viewer: EventViewer,
) {
  const fromDate = startOfCurrentMonth()

  const events = await db.event.findMany({
    where: {
      congregationId,
      template: { key: templateKey },
      startDate: { gte: fromDate },
      ...shownOnSchedules(viewer),
    },
    include: { items: programmeItems(showServices) },
    orderBy: { startDate: 'asc' },
  })
  return events.map(event => withProgramme(event, showServices))
}
