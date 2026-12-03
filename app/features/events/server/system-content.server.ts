import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Runs `fn` as the system's own writes of events' content (plan T13): the untouched-event trigger then leaves the
 * events it writes unmarked, so they stay untouched (spec §5.1a). The recurring-events job giving an event what its kind
 * and its repetition give it, and a restore bringing that back, say so.
 *
 * The setting is local to the transaction (set_config(..., true)): it never reaches another one through the pool.
 * Outside a transaction it would end with its own statement and every write be marked: that is refused before `fn`
 * runs. Afterwards it is what it was before, so a block inside another leaves the outer one saying so, and a person's
 * write later in the same transaction marks again. When `fn` fails, its failure goes through even if the transaction it
 * aborted refuses the reset (its rollback puts the setting back).
 */
export async function asSystemContent<T>(db: TransactionClient, fn: () => Promise<T>): Promise<T> {
  const [{ value: before } = { value: '' }] = await db.$queryRaw<{ value: string | null }[]>`
    SELECT current_setting('app.system_content', true) AS value`
  await db.$executeRaw`SELECT set_config('app.system_content', ${'on'}, true)`
  const [{ value: now } = { value: null }] = await db.$queryRaw<{ value: string | null }[]>`
    SELECT current_setting('app.system_content', true) AS value`
  if (now !== 'on') throw new Error('asSystemContent needs a transaction: the setting would not hold to the next write')
  let result: T
  try {
    result = await fn()
  } catch (failure) {
    await db.$executeRaw`SELECT set_config('app.system_content', ${before ?? ''}, true)`.catch(() => undefined)
    throw failure
  }
  await db.$executeRaw`SELECT set_config('app.system_content', ${before ?? ''}, true)`
  return result
}
