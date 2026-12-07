import type { Job } from 'bullmq'
import JsZip from 'jszip'
import { asItsMainRoom, readRuleAssignees, roomLabel } from '~/features/events'
import {
  kindOfSlot,
  PART_ITEMS,
  SERVICE_ITEMS,
  TEMPLATE_PART_ITEMS,
  TEMPLATE_SERVICE_ITEMS,
} from '~/features/events/index.server'
import { EXPORT_PROGRESS_CAP } from '~/shared/constants/limits'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { type TransactionClient, withScope } from '~/shared/infra/db.server'
import { buildStorageKey, getFileBuffer, uploadFile } from '~/shared/infra/file-storage.server'
import { createLogger } from '~/shared/infra/logger.server'
import { ARCHIVE_VERSION, type ExportOptions, type ManifestJson } from './data-transfer.type'
import type { DataTransferJobData } from './data-transfer-queue.server'
import { exportAudiences } from './export-audiences.server'

const logger = createLogger('export-congregation')

type ExportJobData = Extract<DataTransferJobData, { type: 'export' }>

/**
 * Runs a full congregation export as a background job.
 * Returns the storage key of the generated .unitae archive.
 */
export async function runExport(job: Job<ExportJobData>): Promise<string> {
  const { congregationId, userId, options } = job.data
  await job.updateProgress(0)

  const zip = new JsZip()
  // biome-ignore lint/style/noNonNullAssertion: JsZip.folder only returns null when called on a file entry, not a new folder
  const dataDir = zip.folder('data')!
  const entityCounts: Record<string, number> = {}

  // Every read runs in a short transaction of its own, and the board files are downloaded outside any: the archive
  // of a whole congregation cannot fit in one transaction under its default 5 s timeout.
  const stepNames = await withScope(congregationId, async db =>
    buildExportSteps(db, congregationId, options).map(step => step.name),
  )
  const totalSteps = stepNames.length + (options.includeFiles ? 1 : 0)
  let completedSteps = 0

  for (const name of stepNames) {
    const lines = await withScope(congregationId, db => exportStepLines(db, congregationId, options, name))
    // Written even when empty: a restore tells a newer archive by a file being there (archivedAbsenceEvents).
    const ndjson = lines.map(line => JSON.stringify(line)).join('\n')
    dataDir.file(`${name}.ndjson`, ndjson + (lines.length > 0 ? '\n' : ''))
    entityCounts[name] = lines.length

    completedSteps++
    await job.updateProgress(Math.round((completedSteps / totalSteps) * EXPORT_PROGRESS_CAP))
  }

  if (options.includeFiles) {
    await exportFiles(zip, congregationId)
    completedSteps++
    await job.updateProgress(EXPORT_PROGRESS_CAP)
  }

  const manifest: ManifestJson = {
    version: ARCHIVE_VERSION,
    exportDate: new Date().toISOString(),
    sourceApp: 'unitae',
    entityCounts,
  }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const storageKey = buildStorageKey(congregationId, 'exports', `${job.id}.unitae`)
  await uploadFile(storageKey, buffer, 'application/zip')

  await job.updateProgress(100)

  audit({
    action: AuditAction.CongregationExported,
    congregationId,
    actorId: userId,
    entityType: 'Congregation',
    entityId: congregationId,
    metadata: { entityCounts, includeFiles: options.includeFiles, includeAuditLogs: options.includeAuditLogs },
  })

  logger.info(`Export completed for congregation ${congregationId}`, { storageKey, entityCounts })
  return storageKey
}

interface ExportStep {
  name: string
  export: () => Promise<Record<string, unknown>[]>
}

function exportStepLines(
  db: TransactionClient,
  congregationId: number,
  options: ExportOptions,
  name: string,
): Promise<Record<string, unknown>[]> {
  const step = buildExportSteps(db, congregationId, options).find(each => each.name === name)
  if (step == null) throw new Error(`no export step ${name}`)
  return step.export()
}

/** @internal Exported for integration testing only */
type ExportedRoomRow = {
  id: number
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  hasConflict: boolean
  room: { key: string | null; name: string | null; order: number }
}

/**
 * A part as `programme-part-assignments` writes it: its main room (asItsMainRoom), and for a part held in several rooms
 * a copy per other room, the shape older versions read (2.24): its row's people and conflict, the room as its track and
 * place, under the row's id negated (never an item's), which a 2.24 restore skips for `programme-part-rooms`.
 */
function asCopies<
  T extends { id: number; track: string; trackOrder: number | null; rooms: ExportedRoomRow[] } & RowPeopleOf,
>(item: T) {
  const main = asItsMainRoom(item)
  if (item.rooms.length < 2) return [main]
  // Each copy in its room, as copies were written: the room's name for track (« Salle principale » for an unnamed main
  // room), its place from 1.
  const placed = (row: ExportedRoomRow) => ({
    track: roomLabel({ name: row.room.name, isMain: row.room.key === 'main' }),
    trackOrder: row.room.order + 1,
  })
  const mainRow = item.rooms.find(row => row.room.key === 'main')
  const others = item.rooms
    .filter(row => row !== mainRow)
    .map(row => ({
      ...main,
      id: -row.id,
      ...placed(row),
      assigneeId: row.assigneeId,
      assistantId: row.assistantId,
      externalSpeakerId: row.externalSpeakerId,
      hasConflict: row.hasConflict,
    }))
  return [mainRow == null ? main : { ...main, ...placed(mainRow) }, ...others]
}

/**
 * The parts with every copy in another room after the rest, each in its order: an older version restores them in
 * file order, and a copy met before its main room's would name the meeting's still unnamed main room after itself.
 */
function mainCopiesFirst<T extends { trackOrder: number | null }>(parts: T[]) {
  const other = (part: T) => (part.trackOrder ?? 1) > 1
  return [...parts.filter(part => !other(part)), ...parts.filter(other)]
}

type RowPeopleOf = {
  assigneeId: number | null
  assistantId: number | null
  externalSpeakerId: number | null
  hasConflict: boolean
}

export function buildExportSteps(db: TransactionClient, congregationId: number, options: ExportOptions): ExportStep[] {
  const steps: ExportStep[] = [
    {
      name: 'congregation',
      export: async () => {
        const c = await db.congregation.findUniqueOrThrow({
          where: { id: congregationId },
          select: {
            name: true,
            slug: true,
            domain: true,
            displayName: true,
            emailFromName: true,
            emailFromAddress: true,
            baseUrl: true,
            locale: true,
            timezone: true,
          },
        })
        return [c]
      },
    },
    {
      name: 'settings',
      export: () =>
        db.setting.findMany({
          select: { key: true, value: true },
        }),
    },
    {
      name: 'roles',
      export: () =>
        db.role.findMany({
          select: {
            id: true,
            key: true,
            name: true,
            description: true,
            isBuiltIn: true,
            // Organigram. `parentRoleId` is a *source* id — the importer translates it through
            // the id map in a second pass, because target ids are assigned on insert.
            parentRoleId: true,
            showInOrganigram: true,
            organigramOrder: true,
            organigramNote: true,
            isSinglePerson: true,
          },
        }),
    },
    {
      name: 'role-permissions',
      export: async () => {
        const grants = await db.rolePermission.findMany({
          select: {
            roleId: true,
            permission: { select: { key: true } },
          },
        })
        return grants.map(g => ({ roleId: g.roleId, permissionKey: g.permission.key }))
      },
    },
    {
      name: 'members',
      export: () =>
        db.member.findMany({
          select: {
            id: true,
            firstname: true,
            lastname: true,
            isPublisher: true,
            isMale: true,
            phone: true,
            address: true,
            email: true,
            birthDate: true,
            baptismDate: true,
            isHelder: true,
            isServant: true,
            isAnointed: true,
            dpaCardUpToDate: true,
            survivalBackpackReady: true,
            leftAt: true,
            inactiveAt: true,
            anonymizedAt: true,
            arrivedAt: true,
            lastPastoralVisitAt: true,
            publisherGroupId: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
    },
    {
      name: 'user-accounts',
      export: () =>
        db.userAccount.findMany({
          select: {
            id: true,
            memberId: true,
            firstname: true,
            lastname: true,
            email: true,
            active: true,
            emailVerifiedAt: true,
            platformAdmin: true,
            anonymizedAt: true,
            locale: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
    },
    {
      name: 'user-role-assignments',
      export: () =>
        db.userRoleAssignment.findMany({
          // `kind` decides who leads a service. Dropping it on restore would quietly demote
          // every responsable to a plain member — a change in who may do what.
          select: { userId: true, roleId: true, kind: true },
        }),
    },
    {
      name: 'member-role-assignments',
      export: () =>
        db.memberRoleAssignment.findMany({
          // Since 2.12 the record also holds the roles given by hand, with their seat.
          select: { memberId: true, roleId: true, kind: true },
        }),
    },
    // No `congregation-user-permissions` entry: the direct user→permission edge
    // was dropped in #149. Everything it carried now travels as `roles`,
    // `role-permissions` and `user-role-assignments` above. The importer still
    // reads the old file so archives taken before that keep restoring.
    {
      name: 'publisher-groups',
      export: () =>
        db.publisherGroup.findMany({
          select: {
            id: true,
            name: true,
            adress: true,
            responsibleId: true,
            deputyId: true,
          },
        }),
    },
    {
      name: 'publisher-activities',
      export: () =>
        db.publisherActivity.findMany({
          select: {
            id: true,
            month: true,
            year: true,
            publisherId: true,
            hours: true,
            studies: true,
            type: true,
            isPublisher: true,
            notes: true,
            creditHours: true,
          },
        }),
    },
    {
      name: 'pioneer-enrolments',
      export: () =>
        db.pioneerEnrolment.findMany({
          select: {
            id: true,
            memberId: true,
            type: true,
            startMonth: true,
            startYear: true,
            endMonth: true,
            endYear: true,
            monthlyGoal: true,
          },
        }),
    },
    {
      name: 'emergency-contacts',
      export: () =>
        db.emergencyContact.findMany({
          select: {
            id: true,
            memberId: true,
            name: true,
            relationship: true,
            phone: true,
          },
        }),
    },
    {
      name: 'pioneer-goals',
      // Congregation-scoped, no cross-entity references: the natural key is
      // (serviceYear, type, congregationId). Ids are not exported — the importer
      // upserts on that key (congregationId comes from the import scope).
      export: () =>
        db.pioneerGoal.findMany({
          select: {
            serviceYear: true,
            type: true,
            monthlyHours: true,
          },
        }),
    },
    {
      // The PDF of each congregation's latest list stays out of the archive: it is a copy of what they sent.
      name: 'speaker-congregations',
      export: () =>
        db.speakerCongregation.findMany({
          select: {
            id: true,
            name: true,
            responsibleName: true,
            responsiblePhone: true,
            responsibleEmail: true,
            coordinatorName: true,
            coordinatorPhone: true,
            coordinatorEmail: true,
            listDate: true,
            notes: true,
            ourListSentAt: true,
            ourListSentManually: true,
            ourListSentDigest: true,
          },
        }),
    },
    {
      // Deleted speakers go too, nameless: imported programmes then still read « Orateur extérieur · <assemblée> ».
      name: 'external-speakers',
      export: () =>
        db.externalSpeaker.findMany({
          select: {
            id: true,
            name: true,
            congregationName: true,
            speakerCongregationId: true,
            phone: true,
            phone2: true,
            email: true,
            email2: true,
            notes: true,
            talks: true,
            archivedAt: true,
            anonymizedAt: true,
          },
        }),
    },
    {
      // « Notre liste »: what of each brother goes on the list we send, keyed to his record.
      name: 'our-speakers',
      export: () =>
        db.ourSpeaker.findMany({
          select: {
            memberId: true,
            onList: true,
            talks: true,
            phoneMode: true,
            phoneCustom: true,
            phone2: true,
            emailMode: true,
            emailCustom: true,
            email2: true,
            note: true,
          },
        }),
    },
    {
      name: 'territories',
      export: () =>
        db.territory.findMany({
          select: { id: true, number: true, type: true, notes: true },
        }),
    },
    {
      name: 'territory-kinds',
      export: () =>
        db.territoryKind.findMany({
          select: { id: true, key: true, name: true, isBuiltIn: true },
        }),
    },
    {
      name: 'territory-kind-allowed-roles',
      export: () =>
        db.territoryKindAllowedRole.findMany({
          select: { kindId: true, roleId: true },
        }),
    },
    {
      name: 'territory-card-overlays',
      export: () =>
        db.territoryCardOverlay.findMany({
          select: { id: true, name: true, color: true, paths: true },
        }),
    },
    {
      name: 'territory-perimeter',
      export: () =>
        db.territoryPerimeter.findMany({
          select: { paths: true },
        }),
    },
    {
      name: 'buildings',
      export: () =>
        db.building.findMany({
          select: {
            id: true,
            number: true,
            street: true,
            zip: true,
            latitude: true,
            longitude: true,
            active: true,
            inTerritory: true,
            inOpenData: true,
            lastSeenInSourceAt: true,
            prospectionDate: true,
            notes: true,
            importantNotes: true,
          },
        }),
    },
    {
      name: 'building-entrances',
      export: () =>
        db.buildingEntrance.findMany({
          select: {
            id: true,
            kind: true,
            shopKind: true,
            homes: true,
            phones: true,
            liberals: true,
            access: true,
            isPMR: true,
            isOpenEarly: true,
            isMailboxOpen: true,
            notes: true,
          },
        }),
    },
    {
      name: 'building-accesses',
      export: () =>
        db.buildingAccess.findMany({
          select: { id: true, entranceId: true, type: true, position: true },
        }),
    },
    {
      name: 'building-residential-data',
      export: () =>
        db.buildingResidentialData.findMany({
          select: { id: true, buildingId: true, entranceId: true, homes: true, phones: true, liberals: true },
        }),
    },
    {
      name: 'territory-entrance-links',
      export: async () => {
        const territories = await db.territory.findMany({
          select: { id: true, entrances: { select: { id: true } } },
        })
        const links: { territoryId: number; entranceId: number }[] = []
        for (const t of territories) {
          for (const e of t.entrances) {
            links.push({ territoryId: t.id, entranceId: e.id })
          }
        }
        return links
      },
    },
    {
      name: 'building-entrance-links',
      export: async () => {
        const buildings = await db.building.findMany({
          select: { id: true, entrances: { select: { id: true } } },
        })
        const links: { buildingId: number; entranceId: number }[] = []
        for (const b of buildings) {
          for (const e of b.entrances) {
            links.push({ buildingId: b.id, entranceId: e.id })
          }
        }
        return links
      },
    },
    {
      name: 'attributions',
      export: () =>
        db.attribution.findMany({
          select: {
            id: true,
            type: true,
            publisherId: true,
            territoryId: true,
            startDate: true,
            endDate: true,
            lateDate: true,
            notes: true,
          },
        }),
    },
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
            fieldValues: true,
            assignees: true,
            validFrom: true,
            validUntil: true,
          },
          orderBy: { id: 'asc' },
        })
        return rules.map(rule => ({
          ...rule,
          // Keyed by the duty's item (2.38), which the importer resolves through its id map, as it does every template id.
          assignees: readRuleAssignees(rule.assignees),
        }))
      },
    },
    {
      name: 'events',
      export: () =>
        db.event.findMany({
          select: {
            id: true,
            name: true,
            description: true,
            startDate: true,
            endDate: true,
            // Whole days (2.32).
            allDay: true,
            templateId: true,
            createdById: true,
            createdAt: true,
            // No status from 2.39 on: each schedule carries its own (schedules.ndjson).
            origin: true,
            // The occurrence it stands for, whether it was changed on its own and when it got its kind's
            // schedules (2.34).
            recurrenceRuleId: true,
            occurrenceDay: true,
            changedOnce: true,
            schedulesGivenAt: true,
            // The untouched mark (T13, 2.39): restored once the event's content is in, so a meeting a person changed
            // is not taken for the job's untouched one.
            contentChangedAt: true,
          },
        }),
    },
    {
      // Who each restricted kind, repetition and event is for (2.36): a line each, nobody left on it included.
      name: 'event-audiences',
      export: () => exportAudiences(db, congregationId),
    },
    {
      // Each event's answers to its type's questions (2.27).
      name: 'event-field-values',
      export: () =>
        db.eventFieldValue.findMany({
          select: { eventId: true, fieldId: true, value: true, memberId: true },
          orderBy: [{ eventId: 'asc' }, { fieldId: 'asc' }],
        }),
    },
    {
      // memberId is the person's record (null when the declaring account had none), accountId who declared it — the
      // owner when there is no record.
      name: 'absences',
      export: () =>
        db.absence.findMany({
          select: {
            id: true,
            startDate: true,
            endDate: true,
            note: true,
            memberId: true,
            accountId: true,
            createdAt: true,
          },
          orderBy: { id: 'asc' },
        }),
    },
    {
      name: 'attendance',
      export: () =>
        db.attendance.findMany({
          select: {
            eventId: true,
            inPerson: true,
            inPersonById: true,
            inPersonAt: true,
            online: true,
            onlineById: true,
            onlineAt: true,
          },
        }),
    },
    {
      // Each event's schedules, each with its own status (2.21).
      name: 'schedules',
      export: () =>
        db.schedule.findMany({
          select: {
            id: true,
            eventId: true,
            scheduleTemplateId: true,
            name: true,
            key: true,
            kind: true,
            order: true,
            status: true,
          },
          orderBy: [{ eventId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        }),
    },
    {
      // A programme's rooms, the main room by its key (2.24).
      name: 'schedule-rooms',
      export: () =>
        db.scheduleRoom.findMany({
          select: { id: true, name: true, key: true, order: true, scheduleId: true },
          orderBy: [{ scheduleId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        }),
    },
    // The four item files keep their shape: filled from items now that the writers write them, an item's
    // id standing for the old row's and its template item's legacy key for the template part or service. An importer
    // of any supported version reads them as before.
    {
      name: 'programme-part-assignments',
      export: async () => {
        const items = await db.item.findMany({
          where: PART_ITEMS,
          select: {
            id: true,
            topic: true,
            note: true,
            hasConflict: true,
            name: true,
            section: true,
            track: true,
            trackOrder: true,
            order: true,
            durationMin: true,
            eventId: true,
            presetId: true,
            assigneeId: true,
            assistantId: true,
            allowExternalSpeaker: true,
            externalSpeakerId: true,
            scheduleId: true,
            templateItemId: true,
            rooms: {
              select: {
                id: true,
                assigneeId: true,
                assistantId: true,
                externalSpeakerId: true,
                hasConflict: true,
                room: { select: { key: true, name: true, order: true } },
              },
            },
          },
          orderBy: { id: 'asc' },
        })
        // In the file's own key order: `partId` after `eventId`, as the old rows' columns came. A part's people are its
        // main room's (parallel rooms the writers write them on its rows alone), the file's shape unchanged; a part held in
        // several rooms is also a copy per other room, as older versions read it (2.24), under its row's id negated.
        return mainCopiesFirst(items.flatMap(asCopies)).map(({ templateItemId, eventId, presetId, ...item }) => {
          const { assigneeId, assistantId, allowExternalSpeaker, externalSpeakerId, scheduleId, ...head } = item
          return {
            ...head,
            eventId,
            partId: templateItemId ?? null,
            presetId,
            assigneeId,
            assistantId,
            allowExternalSpeaker,
            externalSpeakerId,
            scheduleId,
          }
        })
      },
    },
    {
      // Each part's room rows, with their people and conflict (2.24).
      name: 'programme-part-rooms',
      export: () =>
        db.itemRoom.findMany({
          where: { item: PART_ITEMS },
          select: {
            itemId: true,
            roomId: true,
            assigneeId: true,
            assistantId: true,
            externalSpeakerId: true,
            hasConflict: true,
          },
          orderBy: [{ itemId: 'asc' }, { roomId: 'asc' }],
        }),
    },
    {
      name: 'programme-part-assignment-allowed-roles',
      // `assignmentId` and `asKind` are the archive's frozen names: the item and its slot read back as the old kind.
      export: async () => {
        const rows = await db.itemAllowedRole.findMany({
          where: { item: PART_ITEMS },
          select: { itemId: true, roleId: true, slot: true },
        })
        return rows.map(r => ({ assignmentId: r.itemId, roleId: r.roleId, asKind: kindOfSlot(r.slot) }))
      },
    },
    {
      name: 'programme-service-role-assignments',
      export: async () => {
        const items = await db.item.findMany({
          where: SERVICE_ITEMS,
          select: {
            id: true,
            note: true,
            hasConflict: true,
            name: true,
            order: true,
            eventId: true,
            presetId: true,
            assigneeId: true,
            scheduleId: true,
            // A group or text holder, and whether it may take one (2.33).
            allowsGroup: true,
            allowsText: true,
            assigneeGroupId: true,
            assigneeText: true,
            templateItemId: true,
          },
          orderBy: [{ eventId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        })
        return items.map(({ templateItemId, presetId, assigneeId, scheduleId, ...head }) => ({
          ...head,
          servicePartId: templateItemId ?? null,
          presetId,
          assigneeId,
          scheduleId,
        }))
      },
    },
    {
      name: 'programme-service-role-assignment-allowed-roles',
      export: async () => {
        const rows = await db.itemAllowedRole.findMany({
          where: { item: SERVICE_ITEMS },
          select: { itemId: true, roleId: true },
        })
        return rows.map(r => ({ assignmentId: r.itemId, roleId: r.roleId }))
      },
    },
    {
      name: 'board-sections',
      export: () =>
        db.boardSection.findMany({
          select: { id: true, name: true, order: true },
        }),
    },
    {
      name: 'board-section-visibility-roles',
      export: () =>
        db.boardSectionVisibilityRole.findMany({
          select: { sectionId: true, roleId: true },
        }),
    },
    {
      name: 'board-documents',
      export: () =>
        db.boardDocument.findMany({
          select: {
            id: true,
            title: true,
            uri: true,
            thumbnailUri: true,
            sectionId: true,
            order: true,
            type: true,
            visibleFrom: true,
            visibleUntil: true,
            isHighlighted: true,
            createdAt: true,
          },
        }),
    },
    {
      name: 'board-document-versions',
      export: () =>
        db.boardDocumentVersion.findMany({
          select: {
            id: true,
            documentId: true,
            uri: true,
            thumbnailUri: true,
            versionNumber: true,
            uploadedById: true,
            createdAt: true,
          },
        }),
    },
    {
      name: 'board-dynamic-document-settings',
      export: () =>
        db.boardDynamicDocumentSettings.findMany({
          select: {
            id: true,
            title: true,
            dynamicType: true,
            dynamicRef: true,
            sectionId: true,
            order: true,
            visibleFrom: true,
            visibleUntil: true,
            isHighlighted: true,
            showServices: true,
            appearance: true,
            dynamicConfig: true,
          },
        }),
    },
    {
      name: 'consent-records',
      export: () =>
        db.consentRecord.findMany({
          select: {
            id: true,
            purpose: true,
            consentedAt: true,
            withdrawnAt: true,
            consentVersion: true,
            ipAddress: true,
            userId: true,
          },
        }),
    },
  ]

  if (options.includeAuditLogs) {
    steps.push(
      {
        name: 'audit-logs',
        export: () =>
          db.auditLog.findMany({
            select: {
              id: true,
              action: true,
              entityType: true,
              entityId: true,
              actorId: true,
              actorEmail: true,
              metadata: true,
              createdAt: true,
            },
          }),
      },
      {
        name: 'data-deletion-records',
        export: () =>
          db.dataDeletionRecord.findMany({
            select: {
              id: true,
              entityType: true,
              entityId: true,
              requestedBy: true,
              requestedAt: true,
              completedAt: true,
            },
          }),
      },
    )
  }

  return steps
}

async function boardFileUris(db: TransactionClient): Promise<string[]> {
  const documents = await db.boardDocument.findMany({
    select: { uri: true, thumbnailUri: true },
  })
  const versions = await db.boardDocumentVersion.findMany({
    select: { uri: true, thumbnailUri: true },
  })

  const found = new Set<string>()
  for (const doc of documents) {
    if (doc.uri) found.add(doc.uri)
    if (doc.thumbnailUri) found.add(doc.thumbnailUri)
  }
  for (const ver of versions) {
    if (ver.uri) found.add(ver.uri)
    if (ver.thumbnailUri) found.add(ver.thumbnailUri)
  }
  return [...found]
}

async function exportFiles(zip: JsZip, congregationId: number): Promise<void> {
  // biome-ignore lint/style/noNonNullAssertion: JsZip.folder() only returns null on file entries
  const filesDir = zip.folder('files')!.folder('board')!

  // The names are read in their own transaction; the downloads below run once it has closed.
  const uris = await withScope(congregationId, boardFileUris)

  for (const uri of uris) {
    const buffer = await getFileBuffer(uri)
    if (buffer) {
      // Store using just the filename part (strip the congregationId/board/ prefix)
      // biome-ignore lint/style/noNonNullAssertion: split('/') always returns at least one element
      const filename = uri.split('/').pop()!
      filesDir.file(filename, buffer)
    } else {
      logger.warn(`File not found in storage during export: ${uri}`, { congregationId })
    }
  }
}
