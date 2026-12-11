import { markAfterCommit, rewindAfterCommit } from './after-commit.server'
import type { TransactionClient } from './db.server'

let next = 0

/**
 * The savepoint itself could not be made or rolled back to: the transaction is aborted, and a best-effort caller must
 * let this through rather than log it, or the action reports a change its commit will discard.
 */
export class SavepointLostError extends Error {
  constructor(cause: unknown) {
    super('could not make or roll back to a savepoint: the transaction is aborted', { cause })
    this.name = 'SavepointLostError'
  }
}

/**
 * Runs a best-effort step of a transaction (a notice after an assignment) in a savepoint. A statement that fails inside
 * it aborts only the step: its own writes are undone and the error rejects, while the transaction goes on and commits
 * what came before. Without it, Postgres aborts the whole transaction, and a caller that catches the error commits
 * nothing, silently: the page reports a change that was never saved. One at a time on a transaction: two at once share
 * its connection and undo each other's savepoints. What the step held for the commit (an instant e-mail) goes with its
 * writes when it rolls back.
 */
export async function inSavepoint<T>(db: TransactionClient, step: () => Promise<T>): Promise<T> {
  next = (next + 1) % 1_000_000
  const name = `best_effort_${next}`
  try {
    await db.$executeRawUnsafe(`SAVEPOINT ${name}`)
  } catch (aborted) {
    // An earlier statement of the transaction failed: there is nothing to save, and nothing will be committed.
    throw new SavepointLostError(aborted)
  }
  const mark = markAfterCommit(db)
  try {
    const value = await step()
    await db.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`)
    return value
  } catch (error) {
    try {
      await db.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`)
    } catch (lost) {
      throw new SavepointLostError(lost)
    }
    rewindAfterCommit(db, mark)
    throw error
  }
}
