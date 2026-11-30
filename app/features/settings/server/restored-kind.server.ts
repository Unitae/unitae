import { isSystemTemplate } from '~/features/events'
import { createLogger } from '~/shared/infra/logger.server'
import type { EntityIdMap } from './data-transfer.type'

// What an archive restores of a type beyond its plain fields: its own responsible (2.26) and its length (2.29), by the
// rules Réglages sets them with.

const logger = createLogger('import-event-templates')

/** The most days a type lasts by default (MAX_KIND_DAYS in events). */
const MAX_DAYS = 31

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
 * The type's length an archive restores (2.29, D14), by the rules Réglages sets it with (setKindDuration): a moment in
 * the day is one day, whole days 1 to 31, and a type counted in attendance never lasts several days (D23): it comes back
 * as one day. An older archive says nothing: left alone.
 */
export function restoredLength(
  record: { wholeDays?: boolean; durationDays?: number },
  attendanceKind: string,
): { wholeDays?: boolean; durationDays?: number } {
  if (record.wholeDays === undefined) return {}
  if (!record.wholeDays) return { wholeDays: false, durationDays: 1 }
  const days = Math.min(MAX_DAYS, Math.max(1, Math.trunc(record.durationDays ?? 1)))
  return { wholeDays: true, durationDays: attendanceKind === 'none' ? days : 1 }
}
