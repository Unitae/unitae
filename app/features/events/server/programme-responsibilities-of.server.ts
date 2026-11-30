import { currentAccountContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { createLogger } from '~/shared/infra/logger.server'
import { programmeResponsibilities } from './programme-responsibilities.server'

type Context = Parameters<typeof withScopeFromContext>[0]
type Responsibilities = { schedules: boolean; kinds: boolean }

const logger = createLogger('programme-responsibilities')

// Read once per request (the context is the request's): the shell, the help and Réglages' gate, loader and index share it.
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
 * Whether the caller answers for some schedule template or some event kind: what opens the schedules' help to a reader
 * the programmes' rights do not already let in (the help pages and the shell's list of articles).
 */
export async function answersForProgrammesOf(context: Context): Promise<boolean> {
  const { schedules, kinds } = await responsibilitiesOf(context)
  return schedules || kinds
}
