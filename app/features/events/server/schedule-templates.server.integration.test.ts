import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import type { TransactionClient } from '~/shared/infra/db.server'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { deleteTemplateScheduleTemplates, ensureKindScheduleTemplate } = await import('./schedule-templates.server')
const { upsertTemplatePart, upsertTemplateServicePart } = await import('./template-items.server')

class Rollback extends Error {}

interface Fixture {
  db: TransactionClient
  congregationId: number
  actorId: number
  template: (name: string, key?: string) => Promise<number>
  /** A programme item written by the item writer, which files it in the kind's programme schedule template. */
  part: (templateId: number, name?: string, order?: number) => Promise<number>
  /** A duty written by the item writer, filed in the kind's duty schedule template. */
  service: (templateId: number, name?: string) => Promise<number>
}

/** Runs `fn` in a congregation of its own, inside a transaction that is rolled back. */
async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `st-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      let counter = 0
      const db = tx as unknown as TransactionClient
      await fn({
        db,
        congregationId,
        actorId,
        template: async (name, key) =>
          (await tx.eventTemplate.create({ data: { name, key: key ?? `${stamp}-${counter++}`, congregationId } })).id,
        part: async (templateId, name = 'Partie', order = counter++) => {
          await upsertTemplatePart(
            db,
            templateId,
            { name, section: '', track: '', order, durationMin: 30, allowExternalSpeaker: false },
            congregationId,
            actorId,
          )
          return (await tx.templateItem.findFirstOrThrow({ where: { name, order, congregationId } })).id
        },
        service: async (templateId, name = 'Sono') => {
          await upsertTemplateServicePart(
            db,
            templateId,
            { name, key: `${stamp}-s${counter++}`, allowedRoleIds: [] },
            congregationId,
            actorId,
          )
          return (await tx.templateItem.findFirstOrThrow({ where: { name, congregationId } })).id
        },
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('ensureKindScheduleTemplate at the same moment', () => {
  it('gives a kind one schedule template of a sort when two writers ask for it together', async () => {
    const stamp = `st-race-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
    const congregationId = (await testDb.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
    const scoped = <T>(fn: (db: TransactionClient) => Promise<T>) =>
      testDb.$transaction(async tx => {
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        return fn(tx as unknown as TransactionClient)
      })
    try {
      const templateId = await scoped(async db => {
        const template = await db.eventTemplate.create({ data: { name: 'Réunion', key: stamp, congregationId } })
        return template.id
      })

      await Promise.all(
        [1, 2].map(() =>
          scoped(async db => {
            await ensureKindScheduleTemplate(db, templateId, congregationId, ScheduleKind.Programme)
            // Holds the transaction open a moment, as the write that follows would.
            await db.$executeRawUnsafe('SELECT pg_sleep(0.2)')
          }),
        ),
      )

      expect(await scoped(db => db.scheduleTemplate.count({ where: { congregationId } }))).toBe(1)
    } finally {
      await scoped(async db => {
        await db.scheduleTemplate.deleteMany({ where: { congregationId } })
        await db.eventTemplate.deleteMany({ where: { congregationId } })
      })
      await testDb.congregation.delete({ where: { id: congregationId } })
    }
  })
})

describe('deleteTemplateScheduleTemplates', () => {
  it('deletes the schedule templates a template suggests, before the template goes', async () => {
    await inCongregation(async ({ db, congregationId, template, part, service }) => {
      const midweek = await template('Réunion de semaine')
      await part(midweek)
      await service(midweek)
      const kept = await template('Réunion de week-end')
      await part(kept)

      await deleteTemplateScheduleTemplates(db, midweek, congregationId)

      expect(await db.scheduleTemplate.count()).toBe(1)
      expect(await db.eventKindScheduleTemplate.findMany({ select: { eventKindId: true } })).toEqual([
        { eventKindId: kept },
      ])
    })
  })

  it('keeps a schedule template another template suggests too', async () => {
    await inCongregation(async ({ db, congregationId, template, part }) => {
      const midweek = await template('Réunion de semaine')
      await part(midweek)
      const other = await template('Réunion spéciale')
      const shared = await db.eventKindScheduleTemplate.findFirstOrThrow({ where: { eventKindId: midweek } })
      await db.eventKindScheduleTemplate.create({
        data: { eventKindId: other, scheduleTemplateId: shared.scheduleTemplateId, order: 0, congregationId },
      })

      await deleteTemplateScheduleTemplates(db, midweek, congregationId)

      expect(await db.scheduleTemplate.count({ where: { id: shared.scheduleTemplateId } })).toBe(1)
    })
  })
})

describe('template items written directly', () => {
  it('files a kind’s item in its first programme template, named after the kind, and a duty in an unnamed one', async () => {
    await inCongregation(async ({ db, congregationId, template, part, service }) => {
      const midweek = await template('Réunion de semaine')
      const lecture = await part(midweek, 'Discours', 1)
      const sono = await service(midweek, 'Sono')

      const programme = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'programme' } })
      const duty = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'duty' } })
      expect(programme.name).toBe('Réunion de semaine')
      expect(duty.name).toBeNull()
      const lectureItem = await db.templateItem.findUniqueOrThrow({ where: { id: lecture } })
      const sonoItem = await db.templateItem.findUniqueOrThrow({ where: { id: sono } })
      expect(lectureItem.scheduleTemplateId).toBe(programme.id)
      expect(sonoItem.scheduleTemplateId).toBe(duty.id)
      expect(await db.scheduleTemplate.count({ where: { congregationId } })).toBe(2)
    })
  })

  it('keeps a kind’s item in a template another kind uses, and takes the ones of its own with it', async () => {
    await inCongregation(async ({ db, congregationId, template, part, service }) => {
      const midweek = await template('Réunion de semaine')
      const other = await template('Réunion spéciale')
      await part(midweek)
      // Its own duties template, which only this kind suggests: the deletion takes it with its item.
      const own = await service(midweek, 'Sono')
      const shared = await db.eventKindScheduleTemplate.findFirstOrThrow({
        where: { eventKindId: midweek, scheduleTemplate: { kind: 'programme' } },
      })
      await db.eventKindScheduleTemplate.create({
        data: { eventKindId: other, scheduleTemplateId: shared.scheduleTemplateId, order: 0, congregationId },
      })
      const kept = await db.templateItem.create({
        data: { name: 'Partagée', order: 2, scheduleTemplateId: shared.scheduleTemplateId, congregationId },
      })

      await deleteTemplateScheduleTemplates(db, midweek, congregationId)

      expect(await db.templateItem.findFirst({ where: { id: own } })).toBeNull()
      const survivor = await db.templateItem.findUniqueOrThrow({ where: { id: kept.id } })
      expect(survivor).toMatchObject({ scheduleTemplateId: shared.scheduleTemplateId })
    })
  })
})
