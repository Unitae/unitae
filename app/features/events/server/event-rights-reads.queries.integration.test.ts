import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import type { TransactionClient } from '~/shared/infra/db.server'

// The reads the editor's and the reorder routes' rights ask of an event's schedules and items. Against the database,
// in a congregation of its own with the default templates, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('./seed-templates.server')
const { firstDutiesSchedule, firstKindScheduleTemplateLink, itemPlacement, schedulesOfEvent } = await import(
  './event-rights-reads.queries'
)

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(run: (tx: TransactionClient, congregationId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `rights-reads-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await seedDefaultTemplates(tx as unknown as TransactionClient, congregationId, 'fr')
      await run(tx as unknown as TransactionClient, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('firstKindScheduleTemplateLink', () => {
  it('gives the first duties template the kind links, in the kind’s order', async () => {
    await inCongregation(async (tx, congregationId) => {
      const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
      const expected = await tx.eventKindScheduleTemplate.findFirstOrThrow({
        where: { eventKindId: kind.id, scheduleTemplate: { kind: 'duty' } },
        orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
      })
      const link = await firstKindScheduleTemplateLink(tx, kind.id, congregationId, ScheduleKind.Duty)
      expect(link).toEqual({ scheduleTemplateId: expected.scheduleTemplateId })
    })
  })

  it('gives nothing for a kind holding no template of that sort', async () => {
    await inCongregation(async (tx, congregationId) => {
      const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
      await tx.eventKindScheduleTemplate.deleteMany({ where: { eventKindId: kind.id } })
      expect(await firstKindScheduleTemplateLink(tx, kind.id, congregationId, ScheduleKind.Duty)).toBeNull()
    })
  })
})

describe('schedulesOfEvent, itemPlacement and firstDutiesSchedule', () => {
  it('answer nothing for an event or an item the congregation does not hold', async () => {
    await inCongregation(async (tx, congregationId) => {
      expect(await schedulesOfEvent(tx, -1, congregationId)).toEqual([])
      expect(await itemPlacement(tx, -1, congregationId)).toBeNull()
      expect(await firstDutiesSchedule(tx, -1, congregationId)).toBeNull()
    })
  })
})
