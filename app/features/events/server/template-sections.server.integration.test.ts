import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// A template's sections exist by their parts (each part carries its section's name): renaming one renames it on every
// part in it, and a part added at a place makes room there. In a congregation of its own, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { makeRoomAtTemplateOrder, renameTemplateSection, orderAtEndOf, placeExists, templatePartPlace } = await import(
  './template-sections.server'
)

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Fixture {
  db: TransactionClient
  congregationId: number
  actorId: number
  /** The kind, which its schedule template is linked to, and its own schedule template. */
  templateId: number
  otherId: number
  scheduleTemplateId: number
  otherScheduleTemplateId: number
  parts: () => Promise<{ name: string; section: string; track: string; trackOrder: number | null; order: number }[]>
}

async function inTemplate(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `sections-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      // A kind and its programme schedule template, linked: the kind's parts are that template's items.
      const kindWithTemplate = async (key: string) => {
        const kind = await tx.eventTemplate.create({ data: { name: key, key: `${stamp}-${key}`, congregationId } })
        const scheduleTemplate = await tx.scheduleTemplate.create({
          data: {
            name: key,
            kind: 'programme',
            congregationId,
            eventKinds: { create: { eventKindId: kind.id, order: 0, congregationId } },
          },
        })
        return { kindId: kind.id, scheduleTemplateId: scheduleTemplate.id }
      }
      const semaine = await kindWithTemplate('semaine')
      const autre = await kindWithTemplate('autre')
      const templateId = semaine.kindId
      const otherId = autre.kindId
      const { scheduleTemplateId } = semaine
      const otherScheduleTemplateId = autre.scheduleTemplateId
      const part = (
        scheduleTemplateOf: number,
        name: string,
        section: string,
        order: number,
        track = '',
        trackOrder?: number,
      ) =>
        tx.templateItem.create({
          data: { name, section, track, trackOrder, order, scheduleTemplateId: scheduleTemplateOf, congregationId },
        })
      await part(scheduleTemplateId, 'Cantique', '', 0)
      await part(scheduleTemplateId, 'Discours', 'Joyaux', 5)
      await part(scheduleTemplateId, 'Lecture', 'Joyaux', 10)
      await part(scheduleTemplateId, 'Conversation', 'Ministère', 15, 'Salle principale', 1)
      await part(scheduleTemplateId, 'Conversation B', 'Ministère', 20, 'Salle B', 2)
      await part(scheduleTemplateId, 'Étude', 'Vie chrétienne', 25)
      await part(otherScheduleTemplateId, 'Ailleurs', 'Joyaux', 0)
      const parts = () =>
        tx.templateItem.findMany({
          where: { scheduleTemplateId },
          select: { name: true, section: true, track: true, trackOrder: true, order: true },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        })
      await fn({
        db: tx as unknown as TransactionClient,
        congregationId,
        actorId,
        templateId,
        otherId,
        scheduleTemplateId,
        otherScheduleTemplateId,
        parts,
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('renameTemplateSection', () => {
  it('renames a section on every part in it, never another template’s, and audits it on the schedule template', async () => {
    await inTemplate(async ({ db, congregationId, actorId, scheduleTemplateId, otherScheduleTemplateId, parts }) => {
      expect(
        await renameTemplateSection(
          db,
          { scheduleTemplateId },
          'Joyaux',
          '  Joyaux de la Parole  ',
          congregationId,
          actorId,
        ),
      ).toBe('renamed')

      expect((await parts()).filter(each => each.section === 'Joyaux de la Parole').map(each => each.name)).toEqual([
        'Discours',
        'Lecture',
      ])
      expect(
        (await db.templateItem.findFirstOrThrow({ where: { scheduleTemplateId: otherScheduleTemplateId } })).section,
      ).toBe('Joyaux')
      // The page's saves are recorded on the schedule template it edits.
      const audited = await db.auditLog.findFirst({ where: { congregationId, entityId: scheduleTemplateId } })
      expect([audited?.action, audited?.entityType]).toEqual(['schedule_template.updated', 'ScheduleTemplate'])
      expect(JSON.parse(audited?.metadata ?? '{}')).toEqual({ section: { from: 'Joyaux', to: 'Joyaux de la Parole' } })
    })
  })

  it('says why it renames nothing: the same name, a name another section carries, a section not there', async () => {
    await inTemplate(async ({ db, congregationId, actorId, scheduleTemplateId, parts }) => {
      const ids = { scheduleTemplateId }
      const before = await parts()
      expect(await renameTemplateSection(db, ids, 'Joyaux', ' Joyaux ', congregationId, actorId)).toBe('unchanged')
      expect(await renameTemplateSection(db, ids, 'Joyaux', 'Ministère', congregationId, actorId)).toBe('taken')
      expect(await renameTemplateSection(db, ids, 'Absente', 'X', congregationId, actorId)).toBe('gone')
      expect(await parts()).toEqual(before)
    })
  })
})

describe('makeRoomAtTemplateOrder', () => {
  it('moves the template’s parts from an order on by one, so a part added there sits in its place', async () => {
    await inTemplate(async ({ db, congregationId, templateId, scheduleTemplateId, parts }) => {
      await makeRoomAtTemplateOrder(db, templateId, 11, congregationId)
      await db.templateItem.create({
        data: { name: 'Nouvelle', section: 'Joyaux', track: '', order: 11, scheduleTemplateId, congregationId },
      })
      expect((await parts()).map(each => each.name)).toEqual([
        'Cantique',
        'Discours',
        'Lecture',
        'Nouvelle',
        'Conversation',
        'Conversation B',
        'Étude',
      ])
    })
  })

  it('moves exactly the parts at and after that order, by one, in this template only (orders one apart)', async () => {
    await inTemplate(async ({ db, congregationId, templateId, scheduleTemplateId, otherScheduleTemplateId, parts }) => {
      await db.templateItem.updateMany({ where: { scheduleTemplateId }, data: { order: { increment: 100 } } })
      for (const [name, order] of [
        ['Un', 1],
        ['Deux', 2],
        ['Trois', 3],
        ['Quatre', 4],
      ] as const) {
        await db.templateItem.create({
          data: { name, section: 'Suite', track: '', order, scheduleTemplateId, congregationId },
        })
      }
      await db.templateItem.updateMany({ where: { scheduleTemplateId: otherScheduleTemplateId }, data: { order: 3 } })

      await makeRoomAtTemplateOrder(db, templateId, 3, congregationId)

      const orders = Object.fromEntries((await parts()).map(each => [each.name, each.order]))
      expect([orders.Un, orders.Deux, orders.Trois, orders.Quatre]).toEqual([1, 2, 4, 5])
      expect(orders.Cantique).toBe(101)
      expect(
        (await db.templateItem.findFirstOrThrow({ where: { scheduleTemplateId: otherScheduleTemplateId } })).order,
      ).toBe(3)
    })
  })
})

describe('templatePartPlace', () => {
  it('reads a part’s section and order, null for a part of another template or not there', async () => {
    await inTemplate(async ({ db, congregationId, templateId, scheduleTemplateId, otherScheduleTemplateId }) => {
      const own = await db.templateItem.findFirstOrThrow({ where: { scheduleTemplateId, name: 'Conversation B' } })
      const other = await db.templateItem.findFirstOrThrow({ where: { scheduleTemplateId: otherScheduleTemplateId } })
      expect(await templatePartPlace(db, templateId, own.id, congregationId)).toEqual({
        section: 'Ministère',
        order: 20,
      })
      expect(await templatePartPlace(db, templateId, other.id, congregationId)).toBeNull()
      expect(await templatePartPlace(db, templateId, 99_999_999, congregationId)).toBeNull()
    })
  })
})

describe('orderAtEndOf', () => {
  it('is after the last part of the section the part goes to, not counting the part itself', async () => {
    await inTemplate(async ({ db, congregationId, templateId, scheduleTemplateId }) => {
      const moving = await db.templateItem.findFirstOrThrow({ where: { scheduleTemplateId, name: 'Étude' } })
      expect(await orderAtEndOf(db, templateId, 'Joyaux', moving.id, congregationId)).toBe(11)
      expect(await orderAtEndOf(db, templateId, 'Ministère', moving.id, congregationId)).toBe(21)
      // Alone in its section: it stays at the end of the template, after the others.
      expect(await orderAtEndOf(db, templateId, 'Vie chrétienne', moving.id, congregationId)).toBe(21)
    })
  })

  it('puts a part out of any section at the end of the template, not after the last part outside a section', async () => {
    await inTemplate(async ({ db, congregationId, templateId, scheduleTemplateId }) => {
      const moving = await db.templateItem.findFirstOrThrow({ where: { scheduleTemplateId, name: 'Discours' } })
      expect(await orderAtEndOf(db, templateId, '', moving.id, congregationId)).toBe(26)
    })
  })

  it('never reads another template’s parts', async () => {
    await inTemplate(async ({ db, congregationId, templateId, otherScheduleTemplateId }) => {
      await db.templateItem.updateMany({ where: { scheduleTemplateId: otherScheduleTemplateId }, data: { order: 500 } })
      expect(await orderAtEndOf(db, templateId, 'Joyaux', null, congregationId)).toBe(11)
    })
  })
})

describe('placeExists', () => {
  it('knows a section another part carries, and no section at all', async () => {
    await inTemplate(async ({ db, congregationId, templateId, scheduleTemplateId }) => {
      const part = await db.templateItem.findFirstOrThrow({ where: { scheduleTemplateId, name: 'Étude' } })
      expect(await placeExists(db, templateId, '', part.id, congregationId)).toBe(true)
      expect(await placeExists(db, templateId, 'Joyaux', part.id, congregationId)).toBe(true)
    })
  })

  it('refuses a section no other part carries (renamed or emptied elsewhere)', async () => {
    await inTemplate(async ({ db, congregationId, templateId, scheduleTemplateId }) => {
      const part = await db.templateItem.findFirstOrThrow({ where: { scheduleTemplateId, name: 'Étude' } })
      expect(await placeExists(db, templateId, 'Vie chrétienne', part.id, congregationId)).toBe(false)
      expect(await placeExists(db, templateId, 'Renommée', part.id, congregationId)).toBe(false)
    })
  })
})
