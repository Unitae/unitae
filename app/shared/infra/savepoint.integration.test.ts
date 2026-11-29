import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// A best-effort step inside a route's transaction (a notice after an assignment): a statement it runs that fails must
// not abort the transaction, or its commit turns into a rollback and the change the page reported saved is lost.
// Rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 2,
    connectionTimeoutMillis: 5000,
  }),
})

const { inSavepoint, SavepointLostError } = await import('./savepoint.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inTransaction<T>(run: (db: TransactionClient, congregationId: number) => Promise<T>): Promise<T> {
  let out: { value: T } | undefined
  try {
    await testDb.$transaction(async raw => {
      const db = raw as unknown as TransactionClient
      const stamp = `savepoint-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await db.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      out = { value: await run(db, congregationId) }
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out.value
}

describe('inSavepoint', () => {
  it('rejects with the step’s error, and leaves the transaction usable with what was written before', async () => {
    const read = await inTransaction(async (db, congregationId) => {
      await db.member.create({ data: { firstname: 'Paul', lastname: 'TEST', congregationId } })
      const failed = await inSavepoint(db, () => db.$executeRawUnsafe('SELECT * FROM "NoSuchTable"')).then(
        () => null,
        (error: unknown) => (error instanceof Error ? 'rejected' : 'thrown a non-error'),
      )
      return { failed, members: await db.member.count({ where: { congregationId } }) }
    })
    expect(read).toEqual({ failed: 'rejected', members: 1 })
  })

  it('undoes only the failed step’s own writes', async () => {
    const read = await inTransaction(async (db, congregationId) => {
      await db.member.create({ data: { firstname: 'Paul', lastname: 'TEST', congregationId } })
      await inSavepoint(db, async () => {
        await db.member.create({ data: { firstname: 'Marc', lastname: 'TEST', congregationId } })
        await db.$executeRawUnsafe('SELECT * FROM "NoSuchTable"')
      }).catch(() => undefined)
      return (await db.member.findMany({ where: { congregationId }, select: { firstname: true } })).map(
        each => each.firstname,
      )
    })
    expect(read).toEqual(['Paul'])
  })

  it('keeps a step that succeeds, and returns what it returns', async () => {
    const read = await inTransaction(async (db, congregationId) => {
      const value = await inSavepoint(db, async () => {
        await db.member.create({ data: { firstname: 'Marc', lastname: 'TEST', congregationId } })
        return 'told'
      })
      // Two in a row, as a route telling two people.
      await inSavepoint(db, () => db.member.create({ data: { firstname: 'Luc', lastname: 'TEST', congregationId } }))
      return { value, members: await db.member.count({ where: { congregationId } }) }
    })
    expect(read).toEqual({ value: 'told', members: 2 })
  })

  // An earlier statement failed and was caught without one (25P02 from then on): nothing can be saved any more, and the
  // step never runs, so a best-effort caller cannot mistake it for a notice that merely failed.
  it('rejects with SavepointLostError, without running the step, on a transaction already aborted', async () => {
    const read = await inTransaction(async db => {
      await db.$executeRawUnsafe('SELECT * FROM "NoSuchTable"').catch(() => undefined)
      let ran = false
      const outcome = await inSavepoint(db, () => {
        ran = true
        return Promise.resolve()
      }).then(
        () => 'resolved',
        (error: unknown) => (error instanceof SavepointLostError ? 'lost' : String(error)),
      )
      return { outcome, ran }
    }).catch((error: unknown) => ({ outcome: `transaction: ${String(error)}`, ran: false }))
    expect(read).toEqual({ outcome: 'lost', ran: false })
  })
})
