import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'

// Starting a schedule from the editor (an item added to a meeting holding none of its sort) asks what « Ajouter un
// planning » asks of the schedule template the kind starts that sort from: its first, in the kind's order. A kind
// using several duties templates gives that one's responsible the right, never another's. Against the database, in a
// congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('~/features/events/server/seed-templates.server')
const { createProgrammeOnDay } = await import('~/features/events/server/programme-creation.server')
const { changesWhatIntentWrites, writesItems } = await import('./_edit-event-rights.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

const nothing = () => false
const checks = { itemInEvent: () => Promise.resolve(null) }
const addService = () => {
  const formData = new FormData()
  formData.set('intent', 'add-service')
  return { intent: 'add-service', formData }
}

describe('changesWhatIntentWrites, starting a duties schedule', () => {
  it('asks the responsible of the kind’s first duties template in its order, never of another', async () => {
    try {
      await testDb.$transaction(async tx => {
        const stamp = `edit-rights-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        await seedDefaultTemplates(db, congregationId, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        const first = await tx.eventKindScheduleTemplate.findFirstOrThrow({
          where: { eventKindId: kind.id, scheduleTemplate: { kind: 'duty' } },
          orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
        })
        // A third duties template linked ahead of the kind's others, made (and linked) before a second one linked after
        // them, and named after it: neither the newest id nor the first name, only the kind's order picks it.
        const ahead = await tx.scheduleTemplate.create({ data: { name: 'Nettoyage', kind: 'duty', congregationId } })
        await tx.eventKindScheduleTemplate.create({
          data: { eventKindId: kind.id, scheduleTemplateId: ahead.id, order: -1, congregationId },
        })
        const second = await tx.scheduleTemplate.create({ data: { name: 'Accueil', kind: 'duty', congregationId } })
        await tx.eventKindScheduleTemplate.create({
          data: { eventKindId: kind.id, scheduleTemplateId: second.id, order: 99, congregationId },
        })
        const lead = async (name: string, scheduleTemplateId: number) => {
          const role = await tx.role.create({ data: { key: `${name}-${stamp}`, name, congregationId } })
          await tx.scheduleTemplate.update({ where: { id: scheduleTemplateId }, data: { responsibleRoleId: role.id } })
          const user = await tx.userAccount.create({
            data: { email: `${name}-${stamp}@test.com`, password: 'x', congregationId },
          })
          await tx.userRoleAssignment.create({ data: { userId: user.id, roleId: role.id, congregationId } })
          return user.id
        }
        const firstLead = await lead('first', first.scheduleTemplateId)
        const secondLead = await lead('second', second.id)
        const aheadLead = await lead('ahead', ahead.id)
        // A meeting of the kind holding no duties schedule yet.
        const event = await tx.event.create({
          data: {
            name: 'Réunion',
            startDate: new Date('2027-05-05T17:00:00Z'),
            endDate: new Date('2027-05-05T19:00:00Z'),
            templateId: kind.id,
            congregationId,
          },
        })
        const asks = (userId: number) =>
          changesWhatIntentWrites(db, nothing, { userId, congregationId }, event, addService(), checks)
        // The kind now starts its duties from the template linked ahead: only its responsible may.
        expect(await asks(aheadLead)).toBe(true)
        expect(await asks(firstLead)).toBe(false)
        expect(await asks(secondLead)).toBe(false)
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  })
})

describe('writesItems, « Appliquer le cahier » on a midweek programme', () => {
  it('lets « Gérer » apply the workbook, and refuses someone who may only assign the parts', async () => {
    try {
      await testDb.$transaction(async tx => {
        const stamp = `apply-workbook-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        await seedDefaultTemplates(db, congregationId, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        const userId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        const meeting = await createProgrammeOnDay(
          db,
          { templateId: kind.id, day: '2027-05-05' },
          { congregationId, timezone: 'Europe/Paris', actorId: userId },
        )
        const applies = (can: (permission: Permission) => boolean) =>
          writesItems(
            db,
            can,
            { userId, congregationId },
            { id: meeting.id, templateId: kind.id },
            { intent: 'apply-workbook', formData: new FormData() },
            checks,
          )
        expect(await applies(permission => permission === Permission.CanManagePrograms)).toBe(true)
        expect(await applies(permission => permission === Permission.CanAssignProgramParts)).toBe(false)
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  })
})
