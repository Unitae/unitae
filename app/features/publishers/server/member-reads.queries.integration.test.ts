import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// The people of a congregation as the pages read them. Against the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { activeMembers, activeMemberNames, memberProfile } = await import('./member-reads.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(run: (tx: TransactionClient, congregationId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `member-reads-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await run(tx as unknown as TransactionClient, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('activeMembers and activeMemberNames', () => {
  it('list the members who have not left, by last then first name, and only those', async () => {
    await inCongregation(async (tx, congregationId) => {
      await tx.member.create({ data: { firstname: 'Zoé', lastname: 'Adam', congregationId } })
      await tx.member.create({ data: { firstname: 'Ana', lastname: 'Adam', congregationId } })
      await tx.member.create({ data: { firstname: 'Bo', lastname: 'Absent', congregationId, leftAt: new Date() } })
      const names = await activeMemberNames(tx, congregationId)
      expect(names.map(({ firstname }) => firstname)).toEqual(['Ana', 'Zoé'])
      expect(Object.keys(names[0] ?? {}).sort()).toEqual(['firstname', 'id', 'lastname'])
      const whole = await activeMembers(tx, congregationId)
      expect(whole.map(({ firstname }) => firstname)).toEqual(['Ana', 'Zoé'])
      expect(whole[0]).toHaveProperty('congregationId', congregationId)
    })
  })
})

describe('memberProfile', () => {
  it('finds a member of the congregation, whether or not they have left, and nothing of another', async () => {
    await inCongregation(async (tx, congregationId) => {
      const gone = await tx.member.create({
        data: { firstname: 'Léa', lastname: 'Parti', congregationId, leftAt: new Date() },
      })
      expect(await memberProfile(tx, gone.id, congregationId)).toMatchObject({ id: gone.id, publisherGroup: null })
      expect(await memberProfile(tx, gone.id, congregationId + 1)).toBeNull()
    })
  })
})
