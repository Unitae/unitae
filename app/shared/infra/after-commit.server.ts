import { createLogger } from '~/shared/infra/logger.server'

// What must happen only once a transaction's writes are saved: an instant e-mail pushed to the queue tells someone of a
// change, so it waits for the commit. withScope holds its transaction's tasks and runs them after the commit, or drops
// them when it rolls back; a savepoint that rolls back drops the tasks held since it opened. A client no transaction
// holds (a test's own transaction, a job's unscoped client) runs the task at once, as before.

const logger = createLogger('after-commit')

type Task = () => Promise<void>

const held = new WeakMap<object, Task[]>()

/** Starts holding the tasks of a transaction, until runAfterCommit or discardAfterCommit. */
export function holdAfterCommit(tx: object): void {
  held.set(tx, [])
}

/** Runs the task once the transaction commits, or at once when no transaction holds this client. */
export function afterCommit(db: object, task: Task): Promise<void> {
  const tasks = held.get(db)
  if (tasks == null) return task()
  tasks.push(task)
  return Promise.resolve()
}

/** The transaction committed: its tasks run, in order. One that fails is logged and the others still run. */
export async function runAfterCommit(tx: object): Promise<void> {
  const tasks = held.get(tx) ?? []
  held.delete(tx)
  for (const task of tasks) {
    try {
      await task()
    } catch (err) {
      logger.error('a task after the commit failed', { err })
    }
  }
}

/** The transaction rolled back: its tasks never run. */
export function discardAfterCommit(tx: object): void {
  held.delete(tx)
}

/** Where the held tasks stand, for a savepoint opening. */
export function markAfterCommit(tx: object): number {
  return held.get(tx)?.length ?? 0
}

/** The savepoint rolled back: the tasks held since its mark go with its writes. */
export function rewindAfterCommit(tx: object, mark: number): void {
  held.get(tx)?.splice(mark)
}
