import { readRuleAssignees, storedRuleAssignees } from '~/features/events'
import { kindOfSlot, TEMPLATE_PART_ITEMS, TEMPLATE_SERVICE_ITEMS } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { ExportStep } from './export-steps.type'

export function meetingTemplateSteps(db: TransactionClient): ExportStep[] {
  return [
    {
      name: 'part-presets',
      export: () =>
        db.partPreset.findMany({
          select: {
            id: true,
            key: true,
            name: true,
            scope: true,
            hasReaderSlot: true,
            speakerLabel: true,
            readerLabel: true,
            allowExternalSpeaker: true,
            // Whether its duties may go to a group or to free text (2.33).
            allowsGroup: true,
            allowsText: true,
            shareMessage: true,
            printsStudentSlip: true,
            isSystem: true,
          },
        }),
    },
    {
      // The midweek workbooks kept for their weeks (2.44): one row per issue, its weeks as read, its uploader's account,
      // and the Mondays its read could not make out (2.47).
      name: 'workbooks',
      export: () =>
        db.workbook.findMany({
          select: {
            id: true,
            issue: true,
            language: true,
            weeks: true,
            unreadWeeks: true,
            uploadedById: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { id: 'asc' },
        }),
    },
    {
      name: 'programme-templates',
      export: () =>
        db.eventTemplate.findMany({
          select: {
            id: true,
            name: true,
            key: true,
            description: true,
            // Its recurrence is the repetitions' (recurrence-rules, 2.34): the kind's own weekday, hours and flag are not
            // carried from 2.39 on.
            color: true,
            attendanceKind: true,
            // The type's own responsible (2.26).
            responsibleRoleId: true,
            // Its length (2.32).
            wholeDays: true,
            durationDays: true,
            // Whether a midweek kind proposes its workbook on creation (2.46).
            proposesWorkbook: true,
          },
        }),
    },
    {
      // Name or catalogue key, kind and responsible role of each schedule template (2.21).
      name: 'schedule-templates',
      export: () =>
        db.scheduleTemplate.findMany({
          select: { id: true, name: true, key: true, kind: true, responsibleRoleId: true },
          orderBy: { id: 'asc' },
        }),
    },
    {
      // Which schedule templates each template suggests, in order (2.21), and whether each is filled in the event form
      // (2.30).
      name: 'kind-schedule-templates',
      export: () =>
        db.eventKindScheduleTemplate.findMany({
          select: { eventKindId: true, scheduleTemplateId: true, order: true, inForm: true },
          orderBy: [{ eventKindId: 'asc' }, { order: 'asc' }],
        }),
    },
    {
      // Each type's questions (2.27).
      name: 'event-kind-fields',
      export: () =>
        db.eventKindField.findMany({
          select: {
            id: true,
            eventKindId: true,
            name: true,
            type: true,
            options: true,
            order: true,
            showOnDocuments: true,
          },
          orderBy: [{ eventKindId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        }),
    },
    {
      // The template parts, by their items' ids (2.38; 2.22's shape otherwise): every part item, in the order the old rows
      // had, so that an import creates them as they were. An importer resolves the id through its id map, of any version.
      name: 'programme-template-parts',
      export: async () => {
        const items = await db.templateItem.findMany({
          where: TEMPLATE_PART_ITEMS,
          select: {
            id: true,
            name: true,
            section: true,
            track: true,
            trackOrder: true,
            order: true,
            durationMin: true,
            speakerLabel: true,
            readerLabel: true,
            allowExternalSpeaker: true,
            presetId: true,
            scheduleTemplateId: true,
          },
          // By position, then the item's id (2.40): a part says no type it is filed under.
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        })
        return items
      },
    },
    {
      // A programme template's rooms, the main room by its key (2.22).
      name: 'schedule-template-rooms',
      export: () =>
        db.scheduleTemplateRoom.findMany({
          select: { id: true, name: true, key: true, order: true, scheduleTemplateId: true },
          orderBy: [{ scheduleTemplateId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        }),
    },
    {
      // The rooms each template part is held in (2.22), by the part's item id (2.38).
      name: 'programme-template-part-rooms',
      export: async () => {
        const rows = await db.templateItemRoom.findMany({
          select: { templateItemId: true, roomId: true },
          orderBy: [{ templateItemId: 'asc' }, { roomId: 'asc' }],
        })
        return rows.map(row => ({ templatePartId: row.templateItemId, roomId: row.roomId }))
      },
    },
    {
      name: 'programme-template-part-allowed-roles',
      export: async () => {
        const rows = await db.templateItemAllowedRole.findMany({
          where: { item: TEMPLATE_PART_ITEMS },
          select: { item: { select: { id: true } }, roleId: true, slot: true },
        })
        return rows.map(row => ({ partId: row.item.id, roleId: row.roleId, asKind: kindOfSlot(row.slot) }))
      },
    },
    {
      name: 'programme-template-service-roles',
      export: async () => {
        // In order: an import creates them in file order, so services sharing an order keep theirs. Whether each may go
        // to a group or to free text is its template item's (2.33).
        const items = await db.templateItem.findMany({
          where: TEMPLATE_SERVICE_ITEMS,
          select: {
            id: true,
            name: true,
            key: true,
            order: true,
            presetId: true,
            scheduleTemplateId: true,
            allowsGroup: true,
            allowsText: true,
          },
          // By position, then the item's id (2.40): a duty says no type it is filed under.
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        })
        return items
      },
    },
    {
      name: 'programme-template-service-role-allowed-roles',
      export: async () => {
        const rows = await db.templateItemAllowedRole.findMany({
          where: { item: TEMPLATE_SERVICE_ITEMS },
          select: { item: { select: { id: true } }, roleId: true },
        })
        return rows.map(row => ({ servicePartId: row.item.id, roleId: row.roleId }))
      },
    },
    {
      // Each kind's repetitions, ended ones included (2.34). Not their mark: a kind's is not carried either, and a
      // restore starts the job again from the restored events. Their assignees name each duty by its template service,
      // as the archive names template duties (2.35); their answers name questions and members, as events' answers do.
      name: 'recurrence-rules',
      export: async () => {
        const rules = await db.recurrenceRule.findMany({
          select: {
            id: true,
            eventKindId: true,
            weekDay: true,
            startTime: true,
            endTime: true,
            name: true,
            // How the events it creates take place (2.41), null when not set.
            format: true,
            fieldValues: true,
            assignees: true,
            validFrom: true,
            validUntil: true,
          },
          orderBy: { id: 'asc' },
        })
        return rules.map(rule => ({
          ...rule,
          // Keyed by the duty's item (2.38), which the importer resolves through its id map, as it does every template id;
          // each holder as the archive stores it (2.42), a rotation's turns alike (2.43).
          assignees: storedRuleAssignees(readRuleAssignees(rule.assignees)),
        }))
      },
    },
  ]
}
