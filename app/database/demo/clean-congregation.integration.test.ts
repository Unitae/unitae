import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { cleanCongregationData } from './seed-demo'

// The demo's cleanup empties a congregation it seeds again: a schedule template no kind uses holds its items, which
// must go before it (the items' owner check). In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('cleanCongregationData', () => {
  it('empties a schedule template no kind uses, items first', async () => {
    let left: number[] | undefined
    try {
      await testDb.$transaction(
        async tx => {
          const stamp = `clean-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
          const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
          const own = await tx.scheduleTemplate.create({ data: { name: 'Visite', kind: 'programme', congregationId } })
          await tx.templateItem.create({
            data: { name: 'Discours', section: '', track: '', order: 0, scheduleTemplateId: own.id, congregationId },
          })
          const duties = await tx.scheduleTemplate.create({ data: { name: 'Zoom', kind: 'duty', congregationId } })
          await tx.templateItem.create({
            data: { name: 'Zoom', key: 'zoom', scheduleTemplateId: duties.id, congregationId },
          })
          await cleanCongregationData(tx as unknown as PrismaClient, congregationId)
          left = [
            await tx.scheduleTemplate.count({ where: { congregationId } }),
            await tx.templateItem.count({ where: { congregationId } }),
          ]
          throw new Rollback()
        },
        { timeout: 30_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    expect(left).toEqual([0, 0])
  })

  it('empties the old rows a previous image wrote, filed under a type, with the type and its events', async () => {
    let left: number[] | undefined
    try {
      await testDb.$transaction(
        async tx => {
          const stamp = `clean-old-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
          const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
          const kind = await tx.eventTemplate.create({
            data: { name: 'Réunion', key: `kind-${stamp}`, congregationId },
          })
          await tx.templatePart.create({
            data: { name: 'Discours', section: '', track: '', order: 0, templateId: kind.id, congregationId },
          })
          await tx.templateServicePart.create({
            data: { name: 'Zoom', key: 'zoom', templateId: kind.id, congregationId },
          })
          await tx.event.create({
            data: {
              name: 'Réunion',
              startDate: new Date('2027-01-07T18:00:00Z'),
              endDate: new Date('2027-01-07T19:00:00Z'),
              templateId: kind.id,
              congregationId,
            },
          })
          await cleanCongregationData(tx as unknown as PrismaClient, congregationId)
          left = [
            await tx.templatePart.count({ where: { congregationId } }),
            await tx.templateServicePart.count({ where: { congregationId } }),
            await tx.eventPart.count({ where: { congregationId } }),
            await tx.event.count({ where: { congregationId } }),
          ]
          throw new Rollback()
        },
        { timeout: 30_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    expect(left).toEqual([0, 0, 0, 0])
  })

  it('empties the old rows of a standalone schedule template, which no type owns (a database a previous image seeded)', async () => {
    let left: number[] | undefined
    try {
      await testDb.$transaction(
        async tx => {
          const stamp = `clean-orphan-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
          const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
          const standalone = await tx.scheduleTemplate.create({
            data: { name: 'Visite seule', kind: 'programme', congregationId },
          })
          // Old rows only: nothing of the template side but them, as a previous image left a standalone template.
          await tx.templatePart.create({
            data: {
              name: 'Discours',
              section: '',
              track: '',
              order: 0,
              scheduleTemplateId: standalone.id,
              congregationId,
            },
          })
          await tx.templateServicePart.create({
            data: { name: 'Zoom', key: 'zoom', scheduleTemplateId: standalone.id, congregationId },
          })
          await cleanCongregationData(tx as unknown as PrismaClient, congregationId)
          left = [
            await tx.templatePart.count({ where: { congregationId } }),
            await tx.templateServicePart.count({ where: { congregationId } }),
            await tx.scheduleTemplate.count({ where: { congregationId } }),
          ]
          throw new Rollback()
        },
        { timeout: 30_000 },
      )
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    expect(left).toEqual([0, 0, 0])
  })
})
