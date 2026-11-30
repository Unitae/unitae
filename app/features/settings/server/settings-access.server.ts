import { programmeResponsibilities } from '~/features/events/index.server'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { createLogger } from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'
import type { SettingsAccess } from '../settings-sections'

type Context = Parameters<typeof withScopeFromContext>[0]
type Responsibilities = { schedules: boolean; kinds: boolean }

const logger = createLogger('settings-access')

// Read once per request (the context is the request's): the shell, the help, Réglages' gate, loader and index share it.
const read = new WeakMap<object, Promise<Responsibilities>>()

/**
 * What the caller answers for: some schedule template, some event kind (D54). One scoped transaction per request; a
 * failure is logged and answers nothing (its own scoped read fails alone, never the caller's transaction).
 */
export function responsibilitiesOf(context: Context): Promise<Responsibilities> {
  const known = read.get(context)
  if (known != null) return known
  const { id } = context.get(currentAccountContext)
  const asked = withScopeFromContext(context, (db, congregationId) =>
    programmeResponsibilities(db, id, congregationId),
  ).catch((error: unknown) => {
    logger.warn('Programme responsibilities not read: answered none', { userId: id, error })
    return { schedules: false, kinds: false }
  })
  read.set(context, asked)
  return asked
}

/**
 * What decides the parts of Réglages a viewer sees (settings-sections): their rights, and whether they answer for some
 * event kind (D70). No query for the templates' managers, who see every kind anyway.
 */
export async function settingsAccessOf(context: Context): Promise<SettingsAccess> {
  const permissions = context.get(permissionsContext)
  if (permissions.has(Permission.CanManageProgramTemplates)) return { permissions }
  return { permissions, answersForKinds: (await responsibilitiesOf(context)).kinds }
}
