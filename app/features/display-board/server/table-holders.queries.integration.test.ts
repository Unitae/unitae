import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// The holders of a schedule's tasks, read from its template in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { scheduleHoldersOf } = await import('./table-holders.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

/** Runs `body` in a congregation of its own, then rolls every write back. */
async function inRolledBackCongregation(body: (tx: TransactionClient, congregationId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `table-holders-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await body(tx as unknown as TransactionClient, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

it('reads a schedule held by groups only as groups', async () => {
  let holders: unknown
  await inRolledBackCongregation(async (tx, congregationId) => {
    const schedule = await tx.scheduleTemplate.create({ data: { name: 'Groupes', kind: 'duty', congregationId } })
    await tx.templateItem.createMany({
      data: [
        { name: 'Nettoyage', scheduleTemplateId: schedule.id, allowsGroup: true, congregationId },
        { name: 'Accueil', scheduleTemplateId: schedule.id, allowsGroup: true, allowsText: true, congregationId },
      ],
    })
    holders = await scheduleHoldersOf(tx, congregationId, schedule.id)
  })
  expect(holders).toBe('groups')
})

it('reads a schedule whose every task is a person’s alone as people', async () => {
  let holders: unknown
  await inRolledBackCongregation(async (tx, congregationId) => {
    const role = await tx.role.create({ data: { key: `speakers-${congregationId}`, isBuiltIn: false, congregationId } })
    const schedule = await tx.scheduleTemplate.create({ data: { name: 'Personnes', kind: 'duty', congregationId } })
    const duty = await tx.templateItem.create({
      data: { name: 'Discours', scheduleTemplateId: schedule.id, congregationId },
    })
    await tx.templateItemAllowedRole.create({
      data: { itemId: duty.id, roleId: role.id, slot: 'main', congregationId },
    })
    await tx.templateItem.create({
      data: { name: 'Lecture', scheduleTemplateId: schedule.id, congregationId },
    })
    holders = await scheduleHoldersOf(tx, congregationId, schedule.id)
  })
  expect(holders).toBe('people')
})

it('reads a schedule that mixes a group’s task with a person’s as mixed', async () => {
  let holders: unknown
  await inRolledBackCongregation(async (tx, congregationId) => {
    const role = await tx.role.create({ data: { key: `readers-${congregationId}`, isBuiltIn: false, congregationId } })
    const schedule = await tx.scheduleTemplate.create({ data: { name: 'Mixte', kind: 'duty', congregationId } })
    await tx.templateItem.create({
      data: { name: 'Nettoyage', scheduleTemplateId: schedule.id, allowsGroup: true, congregationId },
    })
    const person = await tx.templateItem.create({
      data: { name: 'Accueil', scheduleTemplateId: schedule.id, congregationId },
    })
    await tx.templateItemAllowedRole.create({
      data: { itemId: person.id, roleId: role.id, slot: 'main', congregationId },
    })
    holders = await scheduleHoldersOf(tx, congregationId, schedule.id)
  })
  expect(holders).toBe('mixed')
})
