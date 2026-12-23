import { type LastWeekMeeting, listLastWeekAttendance } from '~/features/attendance/index.server'
import {
  DynamicType,
  parseEventsListConfig,
  parseProgrammeConfig,
} from '~/features/display-board/model/dynamic-document.type'
import { parseTableConfig, parseWeekConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { eventsListDocument } from '~/features/display-board/server/events-list-document.server'
import { fetchOrganigramDocument } from '~/features/display-board/server/organigram-document.server'
import { keepChosenSchedules, kindsShowingProgramme } from '~/features/display-board/server/programme-schedules.server'
import { tableDocument } from '~/features/display-board/server/table-document.server'
import { type WeekAgendaReader, weekAgendaDocument } from '~/features/display-board/server/week-agenda-document.server'
import type { EventViewer } from '~/features/events/index.server'
import { getLocale } from '~/i18n/paraglide/runtime'
import { getBoolSetting } from '~/shared/domain/settings.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { CongregationSettingKey } from '~/shared/types/congregation-setting-key'
import { fetchProgrammeByIds, fetchProgrammeByKey } from './dynamic-documents-programme.server'
import { fetchPioneers, fetchPublisherGroups } from './dynamic-documents-roster.server'

/**
 * Fetches live data for a dynamic document. Dispatches by type.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: handles many dynamic document types in a single function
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
