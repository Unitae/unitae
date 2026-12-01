import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Runs `fn` as the system's own writes of events' content (plan T13): the untouched-event trigger then leaves the events
 * it writes unmarked, so they stay untouched (spec §5.1a). The recurring-events job giving its kind's schedules is the
 * one writer that says so.
 *
 * The setting is local to the transaction (set_config(..., true)): it never reaches another one through the pool, and
 * outside a transaction it would do nothing, every write being marked, the safe way. Afterwards it is what it was
 * before, so a block inside another leaves the outer one saying so, and a person's write later in the same transaction
 * marks again. When `fn` fails, its failure goes through even if the transaction it aborted refuses the reset.
 */
export async function asSystemContent<T>(db: TransactionClient, fn: () => Promise<T>): Promise<T> {
  const [{ value: before } = { value: '' }] = await db.$queryRaw<{ value: string | null }[]>`
    SELECT current_setting('app.system_content', true) AS value`
  await db.$executeRaw`SELECT set_config('app.system_content', ${'on'}, true)`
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
