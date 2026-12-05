import type JsZip from 'jszip'
import { isScheduleKind, ScheduleKind, ScheduleStatus, UNNAMED_SCHEDULE_KEY } from '~/features/events'
import { applyKindResponsibles, attachEventItems, syncTemplateScheduleTemplates } from '~/features/events/index.server'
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
 * catalogue, or a second programme for its event (D9), is left out; an unknown status comes back as a draft. Both are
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
 * the archive, or naming another event's), and settleImportedSchedules gives the item one.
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
 * An archive from before the duties had their own responsible (2026-11-24) restores as the upgrade migrated live data
 * (20261128090000_duties_own_responsible): a kind naming a programme responsible and no services one, with services,
 * gives its duties the role they inherited: its duties schedule template's role when it already has one (a kind merged
 * into the congregation's), or the programme's when it has none yet. Read from the archive, kept in memory: a type
 * holds no responsibles of its own besides D54's (plan 9a).
 */
async function withInheritedServiceResponsibles(
  db: TransactionClient,
  responsibles: KindResponsibles,
  congregationId: number,
): Promise<KindResponsibles> {
  const inheriting = [...responsibles].filter(([, roles]) => roles.programme != null && roles.service == null)
  if (inheriting.length === 0) return responsibles
  const kinds = await db.eventTemplate.findMany({
    where: { id: { in: inheriting.map(([id]) => id) }, congregationId, serviceParts: { some: {} } },
    select: {
      id: true,
      scheduleTemplates: {
        where: { scheduleTemplate: { kind: ScheduleKind.Duty } },
        orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
        select: { scheduleTemplate: { select: { responsibleRoleId: true } } },
      },
    },
  })
  const settled = new Map(responsibles)
  for (const kind of kinds) {
    const roles = responsibles.get(kind.id)
    if (roles == null) continue
    const duties = kind.scheduleTemplates[0]?.scheduleTemplate
    settled.set(kind.id, { ...roles, service: duties == null ? roles.programme : duties.responsibleRoleId })
  }
  return settled
}

/**
 * Last: it finds the items that came without a schedule, so every item must be in. An archive that carries its
 * schedules keeps their names and statuses, but for a template it touches: a template merged into one the congregation
 * had (`mergedTemplateIds`), or holding an item that came without a schedule template, is brought up to date by the
 * add_schedules migration's rule (its schedule templates take its name, and an older archive's responsibles, its items
 * join them). An item
 * that came without a schedule (a writer that skipped the dual write, a schedule this version could not restore) joins
 * its event's of its kind, made if missing; the other schedules keep their status. An archive that carries none (2.20
 * and older) gets that rule on every template and event it restored, statuses included, so restoring it gives what
 * migrating live data gives.
 */
export async function settleImportedSchedules(
  zip: JsZip,
  db: TransactionClient,
  congregationId: number,
  mergedTemplateIds: number[] = [],
  /** The archive's type-level responsibles (importTemplateResponsibles). */
  archivedResponsibles: KindResponsibles = new Map(),
) {
  const carriesSchedules = zip.file('data/schedules.ndjson') != null
  // Only an archive without schedule templates gives responsibles (2.20 and older): a newer one carries them there.
  const responsibles = carriesSchedules
    ? archivedResponsibles
    : await withInheritedServiceResponsibles(db, archivedResponsibles, congregationId)
  const withoutTemplate = { scheduleTemplateId: null }
  const templates = await db.eventTemplate.findMany({
    where: {
      congregationId,
      ...(carriesSchedules
        ? {
            OR: [
              { id: { in: mergedTemplateIds } },
              { parts: { some: withoutTemplate } },
              { serviceParts: { some: withoutTemplate } },
            ],
          }
        : {}),
    },
    select: { id: true },
  })
  const repaired = templates.filter(template => !mergedTemplateIds.includes(template.id)).length
  if (carriesSchedules && repaired > 0) {
    logger.info(`Gave ${repaired} restored template(s) the schedule templates their items lacked`, { congregationId })
  }
  for (const template of templates) {
    await syncTemplateScheduleTemplates(db, template.id, congregationId)
    // The sync gives a new schedule template no responsible (plan 9a). An archive without schedule templates (2.20 and
    // older) held its responsibles on its kinds alone: they go onto each restored kind's schedule templates, never onto
    // a kind of the congregation's own it does not carry. A newer one carries them on its schedule templates, its kinds'
    // rows, stale since 6b-1b, saying nothing.
    const roles = responsibles.get(template.id)
    if (!carriesSchedules && roles != null) await applyKindResponsibles(db, template.id, congregationId, roles)
  }

  const withoutSchedule = carriesSchedules ? { scheduleId: null } : {}
  const events = await db.event.findMany({
    where: {
      congregationId,
      OR: [{ eventParts: { some: withoutSchedule } }, { eventServiceParts: { some: withoutSchedule } }],
    },
    select: { id: true },
  })
  if (carriesSchedules && events.length > 0) {
    logger.info(`Gave the items of ${events.length} restored event(s) the schedules they lacked`, { congregationId })
  }
  await attachEventItems(
    db,
    events.map(event => event.id),
    congregationId,
    { keepStatuses: carriesSchedules },
  )
}
