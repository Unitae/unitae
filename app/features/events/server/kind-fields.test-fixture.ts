import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedDefaultTemplates } from './seed-templates.server'

// The congregation the event kinds' question tests run in: the default kinds, a midweek meeting and a member, rolled
// back.

export const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

class Rollback extends Error {}

export interface Fixture {
  db: TransactionClient
  congregationId: number
  actorId: number
  kindId: number
  otherKindId: number
  eventId: number
  memberId: number
}

export async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `fields-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        const actorId = (
          await tx.userAccount.create({ data: { email: `a-${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await seedDefaultTemplates(db, congregationId, 'fr')
        const kindId = (await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })).id
        const otherKindId = (await tx.eventTemplate.findFirstOrThrow({ where: { key: 'weekend-meeting' } })).id
        const eventId = (
          await tx.event.create({
            data: {
              name: 'Meeting',
              startDate: new Date('2027-03-04T18:00:00Z'),
              endDate: new Date('2027-03-04T19:45:00Z'),
              templateId: kindId,
              congregationId,
            },
          })
        ).id
        const memberId = (await tx.member.create({ data: { firstname: 'Alain', lastname: 'DUBOIS', congregationId } }))
          .id
        await fn({ db, congregationId, actorId, kindId, otherKindId, eventId, memberId })
        throw new Rollback()
      },
      { timeout: 20_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

export const disconnect = () => testDb.$disconnect()
