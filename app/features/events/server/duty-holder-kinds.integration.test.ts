import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// Whether a duty may go to a group or to free text is set part by part (spec D61): a meeting created from its type
// copies it from each template item onto its items, like their allowed roles. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('./seed-templates.server')
const { createProgrammeOnDay } = await import('./programme-creation.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('a meeting copies each duty’s holder kinds from its template item', () => {
  it('carries « a group » and « free text » where the template item allows them, and neither elsewhere', async () => {
    let read: { name: string; allowsGroup: boolean; allowsText: boolean }[] = []
    let flagged = ''
    try {
      await testDb.$transaction(
        async tx => {
          const stamp = `holder-kinds-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
          const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
          await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
          const db = tx as unknown as TransactionClient
          const actorId = (
            await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
          ).id
          await seedDefaultTemplates(db, congregationId, 'fr')
          const midweek = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
          const duty = await tx.templateItem.findFirstOrThrow({
            where: {
              legacyServiceId: { not: null },
              scheduleTemplate: { eventKinds: { some: { eventKindId: midweek.id } } },
            },
            orderBy: { id: 'asc' },
          })
          flagged = duty.name
          await tx.templateItem.update({ where: { id: duty.id }, data: { allowsGroup: true, allowsText: true } })
          const meeting = await createProgrammeOnDay(
            db,
            { templateId: midweek.id, day: '2027-07-01' },
            { congregationId, timezone: 'Europe/Paris', actorId },
          )
          read = await tx.item.findMany({
            where: { eventId: meeting.id, schedule: { kind: 'duty' } },
            select: { name: true, allowsGroup: true, allowsText: true },
            orderBy: { order: 'asc' },
          })
          throw new Rollback()
        },
        { timeout: 20_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    expect(read.length).toBeGreaterThan(1)
    expect(read.filter(item => item.allowsGroup && item.allowsText).map(item => item.name)).toEqual([flagged])
    expect(read.filter(item => !item.allowsGroup && !item.allowsText)).toHaveLength(read.length - 1)
  })
})
