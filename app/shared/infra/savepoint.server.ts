import type { TransactionClient } from './db.server'

let next = 0

/**
 * Runs a best-effort step of a transaction (a notice after an assignment) in a savepoint. A statement that fails inside
 * it aborts only the step: its own writes are undone and the error rejects, while the transaction goes on and commits
 * what came before. Without it, Postgres aborts the whole transaction, and a caller that catches the error commits
 * nothing, silently: the page reports a change that was never saved.
 */
export async function inSavepoint<T>(db: TransactionClient, step: () => Promise<T>): Promise<T> {
  next = (next + 1) % 1_000_000
  const name = `best_effort_${next}`
  await db.$executeRawUnsafe(`SAVEPOINT ${name}`)
  try {
    const value = await step()
    await db.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`)
    return value
  } catch (error) {
    await db.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`)
    throw error
  }
}
