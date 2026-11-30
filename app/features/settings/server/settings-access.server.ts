import { responsibleKindIds } from '~/features/events/index.server'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'
import type { SettingsAccess } from '../settings-sections'

type Context = Parameters<typeof withScopeFromContext>[0]

/**
 * What decides the parts of Réglages a viewer sees (settings-sections): their rights, and whether they answer for some
 * event kind (D70). No query for the templates' managers, who see every kind anyway.
 */
export async function settingsAccessOf(context: Context): Promise<SettingsAccess> {
  const permissions = context.get(permissionsContext)
  if (permissions.has(Permission.CanManageProgramTemplates)) return { permissions }
  const { id } = context.get(currentAccountContext)
  const kinds = await withScopeFromContext(context, (db, congregationId) => responsibleKindIds(db, id, congregationId))
  return { permissions, answersForKinds: kinds.length > 0 }
}
