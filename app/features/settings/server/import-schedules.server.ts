import type JsZip from 'jszip'
import { isScheduleKind, ScheduleKind, ScheduleStatus, UNNAMED_SCHEDULE_KEY } from '~/features/events'
import { applyKindResponsibles } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import type { KindResponsibles } from './import-template-responsibles.server'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-schedules')

// An archive carries its schedules from 2.21: schedule templates, which ones each template suggests, each event's
// schedules; the items name theirs. An older archive carries none, and a restore gives them by the add_schedules
// migration's rule (settleImportedSchedules). A row a real export could not have written (an unknown kind, a second
// programme for an event, an item naming another event's schedule) is left out rather than aborting the restore.

interface ScheduleTemplateRecord {
  id: number
  name: string | null
  key: string | null
  kind: string
  responsibleRoleId: number | null
}

interface ScheduleRecord {
  id: number
  eventId: number
  scheduleTemplateId: number | null
  name: string | null
  key: string | null
  kind: string
  order: number
  status: string
  /** When the workbook's proposal was applied to it (2.45); absent from an older archive. */
  workbookFilledAt?: unknown
}

/** An instant as the archive writes it; anything else (absent, unreadable) is null. */
/** An instant of the archive, or null when the value does not read as one. */
export function instantOf(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const instant = new Date(value)
  return Number.isNaN(instant.getTime()) ? null : instant
}

/** Where a schedule's event is kept in the id map, by kind: an item may only join a schedule of its event and kind. */
const SCHEDULE_EVENT = { programme: 'schedule-events-programme', duty: 'schedule-events-duty' } as const

/** A name or a key, never neither (ScheduleTemplate_label_check, Schedule_label_check): the catalogue's when no name. */
function keyOf(record: { name: string | null; key: string | null }, kind: keyof typeof UNNAMED_SCHEDULE_KEY) {
  return record.key ?? (record.name == null ? UNNAMED_SCHEDULE_KEY[kind] : null)
}

/** Before the template items, which name them. A kind outside the catalogue is left out, with a log line. */
export async function importScheduleTemplates(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<ScheduleTemplateRecord>(zip, 'schedule-templates')
  for (const record of records) {
    if (!isScheduleKind(record.kind)) {
      logger.warn('Skipped a schedule template of an unknown kind', { kind: record.kind, congregationId })
      continue
    }
    const created = await db.scheduleTemplate.create({
      data: {
        name: record.name,
        key: keyOf(record, record.kind),
        kind: record.kind,
        responsibleRoleId: idMap.getOptional('roles', record.responsibleRoleId),
        congregationId,
      },
    })
    idMap.set('schedule-templates', record.id, created.id)
  }
}

/**
 * After the events, before their items, which name them. One whose event did not come, of a kind outside the
 * catalogue, or a second programme for its event, is left out; an unknown status comes back as a draft. Both are
 * logged, the way the events' importer logs its own.
 */
export async function importEventSchedules(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<void> {
  const records = await readNdjsonFile<ScheduleRecord>(zip, 'schedules')
  const withProgramme = new Set<number>()
  let skipped = 0
  let unknownStatus = 0
  for (const record of records) {
    const eventId = idMap.getOptional('events', record.eventId)
    if (eventId == null) continue
    if (!isScheduleKind(record.kind) || (record.kind === 'programme' && withProgramme.has(eventId))) {
      skipped++
      continue
    }
    const status = archivedStatus(record.status)
    if (status == null) unknownStatus++
    const created = await db.schedule.create({
      data: {
        eventId,
        scheduleTemplateId: idMap.getOptional('schedule-templates', record.scheduleTemplateId),
        name: record.name,
        key: keyOf(record, record.kind),
        kind: record.kind,
        order: record.order,
        status: status ?? ScheduleStatus.Draft,
        workbookFilledAt: instantOf(record.workbookFilledAt),
        congregationId,
      },
    })
    if (record.kind === 'programme') withProgramme.add(eventId)
    idMap.set('schedules', record.id, created.id)
    idMap.set(SCHEDULE_EVENT[record.kind], created.id, eventId)
  }
  if (skipped > 0) {
    logger.warn(`Skipped ${skipped} schedule(s) of an unknown kind or a second programme`, { congregationId })
  }
  if (unknownStatus > 0) {
    logger.warn(`Imported ${unknownStatus} schedule(s) with an unknown status as drafts`, { congregationId })
  }
}

/** The archived status when this version knows it. */
function archivedStatus(status: string): ScheduleStatus | null {
  return status === ScheduleStatus.Published || status === ScheduleStatus.Draft ? status : null
}

/**
 * The restored schedule an item names, when it is one of the item's own event and of its kind; null otherwise (not in
 * the archive, or naming another event's), and the item's event's schedule of its kind is given instead.
 */
export function scheduleOfItem(
  idMap: EntityIdMap,
  archivedScheduleId: number | null | undefined,
  eventId: number,
  kind: keyof typeof SCHEDULE_EVENT,
): number | null {
  const scheduleId = idMap.getOptional('schedules', archivedScheduleId)
  return scheduleId != null && idMap.getOptional(SCHEDULE_EVENT[kind], scheduleId) === eventId ? scheduleId : null
}

/**
 * The duties schedule templates the congregation had before a restore of an archive without schedule templates (2.20
 * and older), noted before any kind is restored: settleImportedSchedules tells them from the ones the restore made.
 * Empty for a newer archive, which carries its responsibles on its schedule templates.
 */
export async function dutyTemplatesBeforeRestore(
  zip: JsZip,
  db: TransactionClient,
  congregationId: number,
): Promise<ReadonlySet<number>> {
  if (zip.file('data/schedules.ndjson') != null) return new Set()
  const duties = await db.scheduleTemplate.findMany({
    where: { congregationId, kind: ScheduleKind.Duty },
    select: { id: true },
  })
  return new Set(duties.map(duty => duty.id))
}

/**
 * An archive from before the duties had their own responsible (2026-11-24) restores as the upgrade migrated live data
 * (20261128090000_duties_own_responsible): a kind naming a programme responsible and no services one, with services,
 * gives its duties the role they inherited: its duties schedule template's role when the congregation already had that
 * one (a kind merged into the congregation's, `hadBefore`), or the programme's when the restore made it. Read from the
 * archive, kept in memory: a type holds no responsibles of its own apart from the kind's own responsible.
 */
async function withInheritedServiceResponsibles(
  db: TransactionClient,
  responsibles: KindResponsibles,
  congregationId: number,
  hadBefore: ReadonlySet<number>,
): Promise<KindResponsibles> {
  const inheriting = [...responsibles].filter(([, roles]) => roles.programme != null && roles.service == null)
  if (inheriting.length === 0) return responsibles
  const kinds = await db.eventTemplate.findMany({
    // A kind's items are its schedule templates': one of them a duty with a key.
    where: {
      id: { in: inheriting.map(([id]) => id) },
      congregationId,
      scheduleTemplates: { some: { scheduleTemplate: { items: { some: { key: { not: null } } } } } },
    },
    select: {
      id: true,
      scheduleTemplates: {
        where: { scheduleTemplate: { kind: ScheduleKind.Duty } },
        orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
        select: { scheduleTemplate: { select: { id: true, responsibleRoleId: true } } },
      },
    },
  })
  const settled = new Map(responsibles)
  for (const kind of kinds) {
    const roles = responsibles.get(kind.id)
    if (roles == null) continue
    // The restore makes a kind's missing duties schedule template at insert: that one inherits the programme's.
    const duties = kind.scheduleTemplates[0]?.scheduleTemplate
    const kept = duties != null && hadBefore.has(duties.id)
    settled.set(kind.id, { ...roles, service: kept ? duties.responsibleRoleId : roles.programme })
  }
  return settled
}

/**
 * Last: an archive from 2.20 and older holds its responsibles on its kinds alone (no schedule templates): they go onto
 * the schedule templates the restore gave each kind, of their sort (applyKindResponsibles). The items and their
 * schedules were written with theirs: nothing is filed afterwards.
 */
export async function settleImportedSchedules(
  zip: JsZip,
  db: TransactionClient,
  congregationId: number,
  /** The archive's type-level responsibles (importTemplateResponsibles). */
  archivedResponsibles: KindResponsibles = new Map(),
  /** The duties schedule templates the congregation had before the restore (dutyTemplatesBeforeRestore). */
  hadBefore: ReadonlySet<number> = new Set(),
) {
  const carriesSchedules = zip.file('data/schedules.ndjson') != null
  // Only an archive without schedule templates gives responsibles (2.20 and older): a newer one carries them there.
  if (carriesSchedules) return
  const responsibles = await withInheritedServiceResponsibles(db, archivedResponsibles, congregationId, hadBefore)
  for (const [templateId, roles] of responsibles) {
    await applyKindResponsibles(db, templateId, congregationId, roles)
  }
}
