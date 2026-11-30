import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// What the caller answers for through their roles (D54): a schedule template, an event kind, both or neither. Against
// the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { programmeResponsibilities } = await import('./programme-responsibilities.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('programmeResponsibilities', () => {
  it('tells a schedule template’s responsible from a kind’s, and from someone answering for neither', async () => {
    try {
      await testDb.$transaction(async tx => {
        const stamp = `responsibilities-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        const account = async (name: string, roleId?: number) => {
          const { id } = await tx.userAccount.create({
            data: { email: `${name}-${stamp}@test.com`, password: 'x', congregationId },
          })
          if (roleId != null) await tx.userRoleAssignment.create({ data: { userId: id, roleId, congregationId } })
          return id
        }
        const role = (name: string) => tx.role.create({ data: { key: `${name}-${stamp}`, name, congregationId } })
        const programmeRole = await role('programme')
        const kindRole = await role('kind')
        const otherRole = await role('other')
        await tx.scheduleTemplate.create({
          data: { name: 'Programme', kind: 'programme', responsibleRoleId: programmeRole.id, congregationId },
        })
        await tx.eventTemplate.create({
          data: { name: 'Prédication', key: `kind-${stamp}`, responsibleRoleId: kindRole.id, congregationId },
        })
        const read = (userId: number) => programmeResponsibilities(db, userId, congregationId)
        expect(await read(await account('programme', programmeRole.id))).toEqual({ schedules: true, kinds: false })
        expect(await read(await account('kind', kindRole.id))).toEqual({ schedules: false, kinds: true })
        // A role of their own, answering for nothing; and no role at all.
        expect(await read(await account('other', otherRole.id))).toEqual({ schedules: false, kinds: false })
        expect(await read(await account('nobody'))).toEqual({ schedules: false, kinds: false })
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  })
})
