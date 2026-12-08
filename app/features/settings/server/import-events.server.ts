import type JsZip from 'jszip'
import { EventOrigin, EventStatus, EventTemplateKey, isEventFormat, isEventOrigin } from '~/features/events'
import { UNTOUCHED_EVENT } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { archivedAbsenceEvents } from './import-absences.server'
import { readNdjsonFile } from './ndjson-archive'

const logger = createLogger('import-events')

/**
 * Events. An event whose author is not in the archive (or was skipped) keeps going without one, as the events the
 * recurring-events job creates do.
 *
 * An archive from before the day-off events were dropped still has them: they are not restored, only their absences —
 * from the absences file (2.19 on), or from the day-off's author when the file does not cover it. One the file does not
 * cover and whose author did not come is skipped and counted: nothing else says whose it is, so its absence is lost.
 *
 * A fresh congregation already has its first two months of meetings from seeding, untouched: the archive's meetings
 * replace them, and the recurring-events job starts again after the last imported one.
 *
 * An event has no status: the status its archive gave it (from v2.16 on) is not written, but kept in `archived`, by
 * new event id, for the restore of its schedules (restoredScheduleOf). An archive without one, or with a status this
 * version does not know, gives a draft — the latter said in the log.
 */
export async function importEvents(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
  archived = new Map<number, string>(),
  marks = new Map<number, Date | null>(),
): Promise<number[]> {
  const records = await readNdjsonFile<{
    id: number
    name: string
    description: string
    startDate: string
    endDate: string
    templateId: number | null
    createdById: number | null
    createdAt: string
    status?: string // Until v2.38: a 2.39 archive has none.
    origin?: string // Since v2.18.
    /** Since v2.39: the untouched mark, null for an event nobody changed; absent before. */
    contentChangedAt?: string | null
    allDay?: boolean // Since v2.32: whole days; an older archive's events have hours.
    format?: unknown // Since v2.41: the format's member; anything else, or none, is not set.
  }>(zip, 'events')
  if (records.length === 0) return []

  // The archive's own day-off templates (an archive from before the day-off events were dropped): their events are
  // absences, restored as Absence rows only — the template is not restored either (importEventTemplates).
  const dayOffTemplates = new Set(
    (await readNdjsonFile<{ id: number; key: string }>(zip, 'programme-templates'))
      .filter(template => template.key === EventTemplateKey.DayOff)
      .map(template => template.id),
  )
  // A fresh congregation's seeded untouched events go — never one with counts — with every seeded repetition: the job
  // starts again after the last imported meeting, on the archive's weekdays (see importMeetings).
  await db.event.deleteMany({
    where: { congregationId, ...UNTOUCHED_EVENT },
  })
  await db.recurrenceRule.deleteMany({ where: { congregationId } })

  // From 2.19 the absences come from their own file (importAbsences); a day-off it does not cover, and every day-off of
  // an older archive, gets its absence from its author.
  const coveredDayOffs = await archivedAbsenceEvents(zip)
  let rebuilt = 0
  let ownerless = 0
  let unknownStatus = 0
  let unreadableMark = 0
  // Restored from an archive without origins (before v2.18): settleImportedEventOrigins decides them once their parts,
  // services and counts are in. One whose origin this version does not know stays « import ».
  let unknownOrigin = 0
  const withoutOrigin: number[] = []
  const recordOf = new Map<number, number | null>()
  for (const record of records) {
    const templateId = idMap.getOptional('programme-templates', record.templateId)
    const createdById = idMap.getOptional('user-accounts', record.createdById)
    if (record.templateId != null && dayOffTemplates.has(record.templateId)) {
      // A day-off: its absence comes from the absences file when the archive has one that covers it, else from its
      // author — nothing else says whose it is.
      if (coveredDayOffs?.covers(record.id)) continue
      if (createdById == null) {
        ownerless++
        continue
      }
      if (coveredDayOffs != null) rebuilt++
      await writeAbsenceOf(db, { accountId: createdById, record, congregationId }, recordOf)
      continue
    }

    const startDate = new Date(record.startDate)
    const created = await db.event.create({
      data: {
        name: record.name,
        description: record.description,
        startDate,
        endDate: new Date(record.endDate),
        allDay: record.allDay === true,
        format: isEventFormat(record.format) ? record.format : null,
        templateId,
        createdById,
        origin: isEventOrigin(record.origin) ? record.origin : EventOrigin.Import,
        congregationId,
      },
    })
    archived.set(
      created.id,
      importedStatus(record.status, () => unknownStatus++),
    )
    idMap.set('events', record.id, created.id)
    if (record.contentChangedAt !== undefined) {
      const mark = archivedMark(record.contentChangedAt)
      if (mark.unreadable) unreadableMark++
      marks.set(created.id, mark.at)
    }
    if (record.origin == null) withoutOrigin.push(created.id)
    else if (!isEventOrigin(record.origin)) unknownOrigin++
  }
  if (unknownOrigin > 0) {
    logger.warn(`Imported ${unknownOrigin} event(s) with an unknown origin as restored`, { congregationId })
  }
  if (unknownStatus > 0) {
    logger.warn(`Imported ${unknownStatus} event(s) with an unknown status as drafts`, { congregationId })
  }
  if (unreadableMark > 0) {
    logger.warn(`Marked ${unreadableMark} event(s) with an unreadable content mark as changed`, { congregationId })
  }
  if (ownerless > 0) {
    // Counted only when nothing else had them: the absences file did not cover these day-offs.
    logger.warn(`Skipped ${ownerless} absence(s) whose owner was not imported`, { congregationId })
  }
  if (rebuilt > 0) {
    logger.warn(`Rebuilt ${rebuilt} absence(s) from day-off events the absences file did not carry`, { congregationId })
  }
  return withoutOrigin
}

/**
 * The untouched mark an archive gave an event (2.39). A value that is not a date is read as changed, from the restore:
 * an event left untouched by mistake would move with its kind, which a person's change must never do.
 */
function archivedMark(value: string | null): { at: Date | null; unreadable: boolean } {
  if (value == null) return { at: null, unreadable: false }
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? { at: new Date(), unreadable: true } : { at, unreadable: false }
}

/**
 * Sets each restored event's untouched mark as the archive has it (2.39). Run after every writer of the events' content:
 * the database marks an event on each item, schedule, room or answer written to it (event_content_changed), which would
 * mark a job meeting the archive left untouched, and never unmarks one. An archive before 2.39 has no marks: nothing
 * is set here, and the marks its writes gave stand.
 */
export async function restoreContentMarks(
  db: TransactionClient,
  marks: ReadonlyMap<number, Date | null>,
  congregationId: number,
): Promise<void> {
  const untouched = [...marks].flatMap(([id, at]) => (at == null ? [id] : []))
  if (untouched.length > 0) {
    await db.event.updateMany({
      where: { id: { in: untouched }, congregationId },
      data: { contentChangedAt: null },
    })
  }
  for (const [id, at] of marks) {
    if (at == null) continue
    await db.event.updateMany({ where: { id, congregationId }, data: { contentChangedAt: at } })
  }
}

/**
 * A restored absence's Absence row from its archived day-off event — for an archive before 2.19, or a day-off its
 * absences file does not cover: its owner's record when the restored account has one, as the migration does. The event
 * itself is not restored. `recordOf` keeps each account's record once looked up.
 */
async function writeAbsenceOf(
  db: TransactionClient,
  {
    accountId,
    record,
    congregationId,
  }: {
    accountId: number
    record: { startDate: string; endDate: string; description: string; createdAt: string }
    congregationId: number
  },
  recordOf: Map<number, number | null>,
): Promise<void> {
  if (!recordOf.has(accountId)) {
    // Restored earlier in the same import: missing, the restore is broken — fail rather than mis-own the absence.
    const account = await db.userAccount.findFirstOrThrow({
      where: { id: accountId, congregationId },
      select: { memberId: true },
    })
    recordOf.set(accountId, account.memberId)
  }
  await db.absence.create({
    data: {
      startDate: new Date(record.startDate),
      endDate: new Date(record.endDate),
      note: record.description ?? '',
      memberId: recordOf.get(accountId) ?? null,
      accountId,
      createdAt: new Date(record.createdAt),
      congregationId,
    },
  })
}

/**
 * The origin of events an archive did not give one (before v2.18), by the migration's rule, once their parts, services
 * and counts are in: one without an author and with nothing on it was an empty meeting, the job's — it still moves with
 * its template. The others stay « import ».
 */
export async function settleImportedEventOrigins(
  db: TransactionClient,
  eventIds: number[],
  congregationId: number,
): Promise<void> {
  if (eventIds.length === 0) return
  await db.event.updateMany({
    where: {
      id: { in: eventIds },
      congregationId,
      origin: EventOrigin.Import,
      createdById: null,
      items: { none: {} },
      attendance: { is: null },
    },
    data: { origin: EventOrigin.Job },
  })
}

/** The status an event takes: the archive's when this version knows it, a draft otherwise. */
function importedStatus(status: string | undefined, onUnknown: () => void): string {
  if (status === EventStatus.Released || status === EventStatus.Draft) return status
  if (status != null) onUnknown()
  return EventStatus.Draft
}
