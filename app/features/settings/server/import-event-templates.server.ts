import type JsZip from 'jszip'
import type { KindRecurrence } from '~/features/events'
import {
  type AttendanceKind,
  defaultAttendanceKind,
  EventTemplateKey,
  isAttendanceKind,
  seededHours,
} from '~/features/events'
import { listDelegatableRoles } from '~/shared/domain/roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'
import { readNdjsonFile } from './ndjson-archive'
import { restoredLength, restoredResponsible, restoredRestriction } from './restored-kind.server'

const logger = createLogger('import-event-templates')

/**
 * The attendance kind an archived template carries, or null when it says nothing usable: absent (before 2.15), or a
 * kind this version does not know — then an existing template keeps its own and a new one gets its key's default,
 * never a silent « not counted ».
 */
function archivedKind(value: string | undefined, key: string, congregationId: number): AttendanceKind | null {
  if (value == null) return null
  if (isAttendanceKind(value)) return value
  logger.warn(`Unknown attendance kind "${value}" on template "${key}": kept the template's own or its default`, {
    congregationId,
  })
  return null
}

/**
 * The built-in type's old seeded French name reads as 20261203090000_freeform_kind_spelling renamed it, so restoring an
 * archive made before gives what migrating live data gave; any other name stays as the archive has it.
 */
function restoredName(record: { key: string; name: string }): string {
  return record.key === EventTemplateKey.Freeform && record.name === 'Autre événement' ? 'Autre évènement' : record.name
}

/**
 * Restores the archive's event types, and answers what it said of each one's recurrence, by restored kind id: the
 * weekday and hours an archive with no repetitions (2.33 or older) gives a recurring kind's first one (syncRecurringKinds),
 * never read back from the kind's own columns.
 */
export async function importEventTemplates(
  zip: JsZip,
  db: TransactionClient,
  idMap: EntityIdMap,
  congregationId: number,
): Promise<Map<number, KindRecurrence>> {
  const archivedRecurrence = new Map<number, KindRecurrence>()
  const records = await readNdjsonFile<{
    id: number
    name: string
    key: string
    description: string
    /** Until archive 2.38: a 2.39 archive has none, its repetitions are in recurrence-rules (2.34). */
    weekDay?: number | null
    isRecurring?: boolean
    color?: string
    /** From archive 2.15 on. */
    attendanceKind?: string
    /** Until archive 2.38, for its recurrence only (recurrenceOf): never written on the kind. */
    startTime?: string
    endTime?: string
    /** From archive 2.26 on: the type's own responsible. An older archive leaves an existing type's alone. */
    responsibleRoleId?: number | null
    /** From archive 2.32 on: its length. An older archive leaves an existing type's alone. */
    wholeDays?: boolean
    /** From archive 2.46 on: a midweek type proposes its workbook. An older archive leaves an existing type's alone. */
    proposesWorkbook?: boolean
    durationDays?: number
  }>(zip, 'programme-templates')
  // Read once, when an archive names a responsible.
  let roles: Promise<Set<number>> | null = null
  const delegatable = () => {
    roles ??= listDelegatableRoles(db, congregationId).then(each => new Set(each.map(role => role.id)))
    return roles
  }

  for (const archived of records) {
    // An archive from before the day-off events were dropped has their template: it is not restored, and its events
    // come back as absences only (importEvents).
    if (archived.key === EventTemplateKey.DayOff) continue
    const record = { ...archived, name: restoredName(archived) }
    const kind = archivedKind(record.attendanceKind, record.key, congregationId)
    const existing = await db.eventTemplate.findFirst({ where: { key: record.key, congregationId } })
    const exists = existing != null
    const responsible = await restoredResponsible(record, { idMap, delegatable, congregationId, exists })
    const length = restoredLength(
      record,
      kind ?? existing?.attendanceKind ?? defaultAttendanceKind(record.key),
      existing,
    )
    if (existing) {
      await db.eventTemplate.update({
        where: { id_congregationId: { id: existing.id, congregationId } },
        data: {
          name: record.name,
          description: record.description,
          ...(record.color != null ? { color: record.color } : {}),
          // An archive from before attendance says nothing: the template keeps how it counts here.
          ...(kind != null ? { attendanceKind: kind } : {}),
          ...(typeof record.proposesWorkbook === 'boolean' ? { proposesWorkbook: record.proposesWorkbook } : {}),
          ...restoredRestriction(kind, existing),
          ...responsible,
          ...length,
        },
      })
      idMap.set('programme-templates', record.id, existing.id)
      archivedRecurrence.set(existing.id, recurrenceOf(record))
    } else {
      const created = await db.eventTemplate.create({
        data: {
          name: record.name,
          key: record.key,
          description: record.description,
          ...(record.color != null ? { color: record.color } : {}),
          // Same default as the migration gave existing templates.
          attendanceKind: kind ?? defaultAttendanceKind(record.key),
          proposesWorkbook: record.proposesWorkbook === true,
          ...responsible,
          ...length,
          congregationId,
        },
      })
      idMap.set('programme-templates', record.id, created.id)
      archivedRecurrence.set(created.id, recurrenceOf(record))
    }
  }
  return archivedRecurrence
}

/** A type's hours in an archive older than 2.16, which carries none, for a type the seed does not make. */
const UNSAID_HOURS = { startTime: '19:00', endTime: '21:00' }

/**
 * What the archive said of a kind's recurrence, read from the archive and the seed alone (the kind's own columns
 * are neither written nor read): its weekday and hours. An archive older than 2.16 carries no hours: a seeded meeting
 * takes the seed's, as the kind it lands on held them, any other type the hours a new type had.
 */
function recurrenceOf(record: {
  key: string
  weekDay?: number | null
  startTime?: string
  endTime?: string
}): KindRecurrence {
  const unsaid = seededHours(record.key) ?? UNSAID_HOURS
  return {
    weekDay: record.weekDay ?? null,
    startTime: record.startTime ?? unsaid.startTime,
    endTime: record.endTime ?? unsaid.endTime,
    generatedUntil: null,
  }
}
