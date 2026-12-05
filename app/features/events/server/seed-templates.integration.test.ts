import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedDefaultTemplates } from './seed-templates.server'

// A fresh congregation's default types are written as template items, filed in their schedule templates; nothing is
// written to the old template tables (plan 9c, round 4). In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('the default types of a fresh congregation', () => {
  it('writes their parts and duties as template items only, each filed in a schedule template of its sort', async () => {
    const found = { oldRows: -1, items: 0, unfiled: -1, legacy: -1, duties: 0, parts: 0 }
    try {
      await testDb.$transaction(
        async tx => {
          const stamp = `seed-tpl-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
          const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
          await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
          await seedDefaultTemplates(tx as unknown as TransactionClient, congregationId, 'fr')

          const oldParts = await tx.templatePart.count({ where: { congregationId } })
          const oldDuties = await tx.templateServicePart.count({ where: { congregationId } })
          found.oldRows = oldParts + oldDuties
          found.items = await tx.templateItem.count({ where: { congregationId } })
          found.unfiled = await tx.templateItem.count({ where: { congregationId, scheduleTemplateId: null } })
          found.legacy = await tx.templateItem.count({
            where: { congregationId, OR: [{ legacyPartId: { not: null } }, { legacyServiceId: { not: null } }] },
          })
          found.duties = await tx.templateItem.count({
            where: { congregationId, scheduleTemplate: { kind: 'duty' } },
          })
          found.parts = await tx.templateItem.count({
            where: { congregationId, scheduleTemplate: { kind: 'programme' } },
          })
          throw new Rollback()
        },
        { timeout: 20_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }

    expect(found.oldRows).toBe(0)
    expect(found.items).toBeGreaterThan(0)
    expect(found.unfiled).toBe(0)
    expect(found.legacy).toBe(0)
    expect(found.parts).toBeGreaterThan(0)
    expect(found.duties).toBeGreaterThan(0)
  })
})
