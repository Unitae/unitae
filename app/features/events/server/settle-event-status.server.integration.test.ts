import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// An event takes its schedules' status (D51): released while any is published, a draft once none is; one holding no
// schedule keeps its own (D46). Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { settleEventStatus } = await import('./settle-event-status.server')

afterAll(async () => {
  await testDb.$disconnect()
})

describe('settleEventStatus', () => {
  it('releases an event with a published schedule, drafts one with none, and leaves one holding no schedule', async () => {
    let statuses: string[] = []
    try {
      await testDb.$transaction(async (tx: Tx) => {
        const stamp = `settle-${process.pid}-${Date.now()}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const event = async (status: string, schedule: string | null) => {
          const created = await tx.event.create({
            data: { name: 'E', status, startDate: new Date(), endDate: new Date(), congregationId },
          })
          if (schedule != null) {
            await tx.schedule.create({
              data: { eventId: created.id, kind: 'duty', name: 'S', status: schedule, congregationId },
            })
          }
          return created.id
        }
        const ids = [await event('draft', 'published'), await event('released', 'draft'), await event('released', null)]
        await settleEventStatus(tx, ids, congregationId)
        statuses = (await tx.event.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } })).map(e => e.status)
        throw new Rollback()
      })
    } catch (caught) {
      if (!(caught instanceof Rollback)) throw caught
    }
    expect(statuses).toEqual(['released', 'draft', 'released'])
  })
})
