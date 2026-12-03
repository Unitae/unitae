import { isSystemTemplate, MAX_KIND_DAYS } from '~/features/events'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'

// What an archive restores of a type beyond its plain fields: its own responsible (2.26), its length (2.32) and, when it
// is counted, no default audience (2.36), by the rules Réglages sets them with.

const logger = createLogger('import-event-templates')

/**
 * The type's own responsible an archive restores (2.26, D54), by the rules Réglages sets it with
 * (setEventKindResponsible): never on a built-in type, and only a role the congregation may delegate. Where the
 * setter refuses a new role and keeps one already stored, the import clears it: an archive's role is always new here.
 * A role that did not come back leaves an existing type's responsible as it is, and gives a new one none; both are
 * logged. An older archive says nothing: left alone.
 */
export async function restoredResponsible(
  record: { key: string; responsibleRoleId?: number | null },
  context: { idMap: EntityIdMap; delegatable: () => Promise<Set<number>>; congregationId: number; exists: boolean },
): Promise<{ responsibleRoleId?: number | null }> {
  const { idMap, delegatable, congregationId, exists } = context
  if (record.responsibleRoleId === undefined) return {}
  if (record.responsibleRoleId === null || isSystemTemplate(record.key)) return { responsibleRoleId: null }
  const archivedRoleId = record.responsibleRoleId
  const roleId = idMap.getOptional('roles', archivedRoleId)
  if (roleId == null) {
    const outcome = exists ? 'left as it is' : 'named no one'
    logger.warn(`The responsible of type "${record.key}" did not come back with the roles: ${outcome}`, {
      congregationId,
      archivedRoleId,
    })
    return {}
  }
  if (!(await delegatable()).has(roleId)) {
    logger.warn(`The responsible of type "${record.key}" may not be one: named no one`, {
      congregationId,
      archivedRoleId,
    })
    return { responsibleRoleId: null }
  }
  return { responsibleRoleId: roleId }
}

/**
 * The type's length an archive restores (2.32, D14), by the rules Réglages sets it with (setKindDuration): a moment in
 * the day is one day, whole days 1 to 31, and a type counted in attendance never
 * lasts several days (D23): it comes back as one day. A built-in type keeps its own. An older archive says nothing of
 * the length, but may count the type in attendance: a type that lasts several days here then comes back as one day.
 * Every adjustment is logged.
 */
export function restoredLength(
  record: { id?: number; key: string; wholeDays?: boolean; durationDays?: unknown },
  attendanceKind: string,
  existing?: { wholeDays: boolean; durationDays: number } | null,
): { wholeDays?: boolean; durationDays?: number } {
  const counted = attendanceKind !== 'none'
  const adjusted = (reason: string, length: { wholeDays?: boolean; durationDays?: number }) => {
    logger.warn('Archive type length adjusted', { reason, archivedId: record.id, key: record.key, ...length })
    return length
  }
  if (isSystemTemplate(record.key)) {
    return record.wholeDays === undefined ? {} : adjusted('built-in type keeps its own', {})
  }
  if (record.wholeDays === undefined) {
    // An older archive: the length stays, unless it now counts a type that lasts several days.
    if (existing == null) return {}
    if (counted && existing.durationDays > 1) return adjusted('counted type lasts one day', { durationDays: 1 })
    return {}
  }
  if (record.wholeDays !== true) {
    if (record.wholeDays !== false) return adjusted('not a yes or no', { wholeDays: false, durationDays: 1 })
    return { wholeDays: false, durationDays: 1 }
  }
  const asked = typeof record.durationDays === 'number' ? Math.trunc(record.durationDays) : Number.NaN
  const days = Number.isFinite(asked) ? Math.min(MAX_KIND_DAYS, Math.max(1, asked)) : 1
  if (counted && days > 1) return adjusted('counted type lasts one day', { wholeDays: true, durationDays: 1 })
  if (days !== asked) return adjusted('days out of range', { wholeDays: true, durationDays: days })
  return { wholeDays: true, durationDays: days }
}

/**
 * An existing type loses its default audience once the archive counts it midweek or weekend (D62; the database refuses it
 * otherwise, undoing the restore): logged. Its rows go with importAudiences, and what it creates is for everyone.
 */
export function restoredRestriction(
  attendanceKind: string | null,
  existing: { id: number; key: string; restricted: boolean },
): { restricted?: false } {
  if (!existing.restricted || (attendanceKind !== 'midweek' && attendanceKind !== 'weekend')) return {}
  logger.warn(`Type "${existing.key}" is counted: its default audience was removed`, { kindId: existing.id })
  return { restricted: false }
}
