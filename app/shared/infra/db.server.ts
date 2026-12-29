import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '~/database/generated/client'
import { LockTimeoutError } from '~/shared/errors/app-error.server'
import { discardAfterCommit, holdAfterCommit, runAfterCommit } from '~/shared/infra/after-commit.server'

const poolMax = Number.parseInt(process.env.DB_POOL_MAX ?? '10', 10)
const connectionString = process.env.DB_RUNTIME_URL ?? process.env.DB_URL
const adapter = new PrismaPg({
  connectionString,
  max: poolMax,
  connectionTimeoutMillis: 5000,
})
const db = new PrismaClient({ adapter })

// Unscoped = same client, no SET LOCAL → RLS allows all rows (for login, setup, health)
const unscopedDb = db

type TransactionOptions = Parameters<typeof db.$transaction>[1] & {
  /**
   * How long a statement may wait for something another transaction holds. Past it, everything is undone and
   * LockTimeoutError is thrown. For a page that has a person's work to keep: left out, a wait lasts until `timeout`.
   */
  lockTimeoutMs?: number
}

/**
 * Runs a callback inside a PostgreSQL transaction with tenant-scoped RLS.
 *
 * Sets the app.congregation_id setting transaction-locally (via
 * set_config(..., true), the equivalent of SET LOCAL), which is
 * automatically unset when the transaction ends. This prevents leaking
 * congregation context across requests via the connection pool.
 *
 * The callback receives `(tx, congregationId)` — the scoping `congregationId` is
 * handed through so service helpers can add it to their `where` clauses
 * (defence-in-depth over RLS) without re-reading it from context.
 *
 * `options` is passed through to `db.$transaction` — use it to extend
 * the default 5s `timeout` for long-running batch work (e.g. imports).
 */
async function withScope<T>(
  congregationId: number,
  fn: (tx: TransactionClient, congregationId: number) => Promise<T>,
  { lockTimeoutMs, ...options }: TransactionOptions = {},
): Promise<T> {
  // What must wait for the commit (an instant e-mail, see after-commit.server.ts) is held on the transaction, run once
  // it commits, and dropped when it rolls back.
  let scoped: TransactionClient | undefined
  try {
    const value = await db.$transaction(async tx => {
      scoped = tx
      holdAfterCommit(tx)
      // Bound parameter (not string interpolation) so this security-critical
      // statement stays injection-proof even if congregationId ever stops being a number.
      // `set_config(..., true)` is the transaction-local equivalent of `SET LOCAL`.
      await tx.$executeRawUnsafe('SELECT set_config($1, $2, true)', 'app.congregation_id', String(congregationId))
      if (lockTimeoutMs != null) {
        await tx.$executeRawUnsafe('SELECT set_config($1, $2, true)', 'lock_timeout', String(lockTimeoutMs))
      }
      // congregationId is also handed to the callback so service helpers can scope
      // their `where` clauses by it (defence-in-depth over RLS) without re-reading context.
      return fn(tx, congregationId)
    }, options)
    if (scoped != null) await runAfterCommit(scoped)
    return value
  } catch (error) {
    if (scoped != null) discardAfterCommit(scoped)
    if (lockTimeoutMs != null && isLockTimeout(error)) throw new LockTimeoutError({ cause: error })
    throw error
  }
}

/** PostgreSQL's `lock_not_available`, which Prisma wraps under a different code for a raw query and for a model's. */
function isLockTimeout(error: unknown): boolean {
  const { meta } = (error ?? {}) as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } }
  return meta?.driverAdapterError?.cause?.originalCode === '55P03'
}

type TransactionClient = Parameters<Parameters<typeof db.$transaction>[0]>[0]

export type { TransactionClient, TransactionOptions }
export { unscopedDb, withScope }
