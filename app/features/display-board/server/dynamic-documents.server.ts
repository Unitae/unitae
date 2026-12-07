import {
  type AvailableDynamicType,
  DynamicType,
  type ProgrammeDynamicConfig,
  parseEventsListConfig,
  parseProgrammeConfig,
} from '~/features/display-board/model/dynamic-document.type'
import { parseTableConfig, parseWeekConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { eventsListPreview } from '~/features/display-board/server/events-list-document.server'
import { getOrganigramPreview, hasOrganigram } from '~/features/display-board/server/organigram-document.server'
import { chosenScheduleWhere } from '~/features/display-board/server/programme-schedules.server'
import { tablePreview } from '~/features/display-board/server/table-document.server'
import { weekAgendaPreview } from '~/features/display-board/server/week-agenda-document.server'
import { ScheduleStatus } from '~/features/events'
import { type EventViewer, shownOnSchedules } from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { TransactionClient } from '~/shared/infra/db.server'
import { currentPioneerWhere } from './dynamic-documents-roster.server'

// The re-exports below keep this file the one import path of the dynamic documents' service, whichever module holds them.
export type { AvailableDynamicType, ProgrammeDynamicConfig }
export { parseProgrammeConfig }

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

    // A document choosing its schedules previews the next meeting it lists: one holding a published chosen one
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

export { getDynamicDocumentData } from './dynamic-documents-data.server'
export { startOfCurrentMonth } from './dynamic-documents-programme.server'
export { getContentVersion } from './dynamic-documents-versions.server'
