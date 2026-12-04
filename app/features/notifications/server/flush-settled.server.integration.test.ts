import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// The flush's read of settled notices, on the database (D82): a page at a time until a page is short, each row once,
// none still waiting. Rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 2,
    connectionTimeoutMillis: 5000,
  }),
})
class Rollback extends Error {}

const { settledRows } = await import('./flush-settled.server')

afterAll(async () => {
  await testDb.$disconnect()
})

async function rolledBack<T>(fn: (tx: Parameters<Parameters<typeof testDb.$transaction>[0]>[0]) => Promise<T>) {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        result = await fn(tx)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

describe('settledRows', () => {
  it('reads every settled notice past a page, once each, and none still waiting', async () => {
    const outcome = await rolledBack(async tx => {
      const stamp = `flush-${process.pid}-${Date.now()}`
      const { id: congregationId } = await tx.congregation.create({
        data: { name: stamp, slug: stamp, active: true },
      })
      const now = new Date()
      const settled = new Date(now.getTime() - 60_000)
      const notice = (index: number, debounceUntil: Date) => ({
        type: 'programme.assignment.assigned',
        entityType: 'Item',
        entityId: index,
        payload: '{}',
        debounceKey: `${stamp}:${index}`,
        debounceUntil,
        congregationId,
      })
      await tx.notificationEvent.createMany({
        data: Array.from({ length: 1003 }, (_, index) => notice(index, settled)),
      })
      await tx.notificationEvent.create({ data: notice(5000, new Date(now.getTime() + 60_000)) })
      const rows = (await settledRows(tx, now)).filter(row => row.congregationId === congregationId)
      return {
        count: rows.length,
        distinct: new Set(rows.map(row => row.id)).size,
        waiting: rows.some(row => row.entityId === 5000),
      }
    })
    expect(outcome).toEqual({ count: 1003, distinct: 1003, waiting: false })
  })
})
