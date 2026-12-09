import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// The reads beside the event page's programme. Against the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { eventTypeRef, scheduleTemplatesOfEvent, slotPartOf, slotServiceOf } = await import('./event-page.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(run: (tx: TransactionClient, congregationId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `event-page-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await run(tx as unknown as TransactionClient, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('event page reads', () => {
  it('find nothing for an event, a part or a service the congregation does not hold', async () => {
    await inCongregation(async (tx, congregationId) => {
      expect(await eventTypeRef(tx, -1, congregationId)).toBeNull()
      expect(await scheduleTemplatesOfEvent(tx, -1, congregationId)).toEqual([])
      expect(await slotPartOf(tx, -1, congregationId)).toBeNull()
      expect(await slotServiceOf(tx, -1, congregationId)).toBeNull()
    })
  })
})
