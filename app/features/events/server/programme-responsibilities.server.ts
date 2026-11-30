import { resolveEffectiveRoleIds } from '~/shared/auth/permissions.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * What the caller answers for through the roles they hold: some schedule template, some event kind (D54). One read of
 * their roles for both, which the shell, the help and Réglages share (once per request, through responsibilitiesOf in
 * programme-responsibilities-of.server).
 */
export async function programmeResponsibilities(
  db: TransactionClient,
  userId: number,
  congregationId: number,
): Promise<{ schedules: boolean; kinds: boolean }> {
  const roleIds = await resolveEffectiveRoleIds(db, userId, congregationId)
  if (roleIds.length === 0) return { schedules: false, kinds: false }
  const [templates, kinds] = await Promise.all([
    db.scheduleTemplate.count({ where: { congregationId, responsibleRoleId: { in: roleIds } } }),
    db.eventTemplate.count({ where: { congregationId, responsibleRoleId: { in: roleIds } } }),
  ])
  return { schedules: templates > 0, kinds: kinds > 0 }
}
