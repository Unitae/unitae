import { describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({
    error: () => undefined,
    warn: () => undefined,
    info: () => undefined,
    debug: () => undefined,
  }),
}))

const { afterCommit, discardAfterCommit, holdAfterCommit, markAfterCommit, rewindAfterCommit, runAfterCommit } =
  await import('./after-commit.server')

/** A stand-in transaction: only its identity matters. */
function transaction(): object {
  return {}
}

/** A task that writes down that it ran. */
function record(ran: string[], what: string): () => Promise<void> {
  return () => {
    ran.push(what)
    return Promise.resolve()
  }
}

describe('afterCommit', () => {
  it('runs the task at once on a client no transaction holds', async () => {
    const ran: string[] = []
    await afterCommit(transaction(), record(ran, 'now'))
    expect(ran).toEqual(['now'])
  })

  it('holds the tasks of a held transaction until it commits, then runs them once, in order', async () => {
    const tx = transaction()
    const ran: string[] = []
    holdAfterCommit(tx)
    await afterCommit(tx, record(ran, 'first'))
    await afterCommit(tx, record(ran, 'second'))
    expect(ran).toEqual([])

    await runAfterCommit(tx)
    expect(ran).toEqual(['first', 'second'])
    await runAfterCommit(tx)
    expect(ran).toEqual(['first', 'second'])
  })

  it('never runs the tasks of a transaction that rolled back', async () => {
    const tx = transaction()
    const ran: string[] = []
    holdAfterCommit(tx)
    await afterCommit(tx, record(ran, 'lost'))
    discardAfterCommit(tx)
    await runAfterCommit(tx)
    expect(ran).toEqual([])
  })

  it('drops the tasks held since a mark when the transaction rewinds to it (a savepoint rolled back)', async () => {
    const tx = transaction()
    const ran: string[] = []
    holdAfterCommit(tx)
    await afterCommit(tx, record(ran, 'kept'))
    const mark = markAfterCommit(tx)
    await afterCommit(tx, record(ran, 'undone'))
    rewindAfterCommit(tx, mark)
    await runAfterCommit(tx)
    expect(ran).toEqual(['kept'])
  })

  it('runs the other tasks when one fails after the commit', async () => {
    const tx = transaction()
    const ran: string[] = []
    holdAfterCommit(tx)
    await afterCommit(tx, () => Promise.reject(new Error('queue down')))
    await afterCommit(tx, record(ran, 'after'))
    await runAfterCommit(tx)
    expect(ran).toEqual(['after'])
  })
})
