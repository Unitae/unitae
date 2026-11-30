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
  it('carries « a group » and « free text » each where the template item allows it, and neither elsewhere', async () => {
    let read: { templateItemId: number | null; allowsGroup: boolean; allowsText: boolean }[] = []
    const flagged = { groupOnly: 0, textOnly: 0 }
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
          const [first, second] = await tx.templateItem.findMany({
            where: {
              legacyServiceId: { not: null },
              scheduleTemplate: { eventKinds: { some: { eventKindId: midweek.id } } },
            },
            orderBy: { id: 'asc' },
            take: 2,
          })
          flagged.groupOnly = first.id
          flagged.textOnly = second.id
          await tx.templateItem.update({ where: { id: first.id }, data: { allowsGroup: true } })
          await tx.templateItem.update({ where: { id: second.id }, data: { allowsText: true } })
          const meeting = await createProgrammeOnDay(
            db,
            { templateId: midweek.id, day: '2027-07-01' },
            { congregationId, timezone: 'Europe/Paris', actorId },
          )
          read = await tx.item.findMany({
            where: { eventId: meeting.id, schedule: { kind: 'duty' } },
            select: { templateItemId: true, allowsGroup: true, allowsText: true },
            orderBy: { order: 'asc' },
          })
          throw new Rollback()
        },
        { timeout: 20_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    expect(read.length).toBeGreaterThan(2)
    const kindsOf = (templateItemId: number) => read.find(item => item.templateItemId === templateItemId)
    expect(kindsOf(flagged.groupOnly)).toMatchObject({ allowsGroup: true, allowsText: false })
    expect(kindsOf(flagged.textOnly)).toMatchObject({ allowsGroup: false, allowsText: true })
    expect(read.filter(item => !item.allowsGroup && !item.allowsText)).toHaveLength(read.length - 2)
  })
})
