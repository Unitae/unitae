import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

// Template items written directly by Réglages (plan 9c, round 3): no old row is written. A part and a duty made on a
// type reach the meetings made from it with their roles and rooms; the editor's room choice wins over the defaults; a
// duplicate and a deletion of a schedule template take their items with them. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { upsertTemplatePart, upsertTemplateServicePart } = await import('./template-items.server')
const { addTemplateRoom } = await import('./template-rooms.server')
const { createProgrammeOnDay } = await import('./programme-creation.server')
const { duplicateScheduleTemplate } = await import('./duplicate-schedule-template.server')
const { deleteScheduleTemplate } = await import('./delete-schedule-template.server')

class Rollback extends Error {}

afterAll(async () => {
  await flushPendingAuditWrites()
  await testDb.$disconnect()
})

interface Fixture {
  db: TransactionClient
  congregationId: number
  actorId: number
  stamp: string
}

/** Runs `fn` in a congregation of its own, rolled back. */
async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `tid-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await fn({ db: tx as unknown as TransactionClient, congregationId, actorId, stamp })
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

/** A type with its role and a timing for its meetings. */
async function kindFixture({ db, congregationId, stamp }: Fixture) {
  const kind = await db.eventTemplate.create({
    data: {
      name: 'Visite',
      key: stamp,
      weekDay: 2,
      startTime: '19:00',
      endTime: '20:45',
      congregationId,
    },
  })
  const role = await db.role.create({ data: { key: `r-${stamp}`, name: 'Orateur', congregationId } })
  return { kindId: kind.id, roleId: role.id }
}

describe('template items written directly (plan 9c, round 3)', () => {
  it('a part and a duty made on a type reach a meeting made from it, with their roles', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId } = fixture
      const { kindId, roleId } = await kindFixture(fixture)
      await upsertTemplatePart(
        db,
        kindId,
        {
          name: 'Discours',
          section: 'Joyaux',
          track: '',
          order: 1,
          durationMin: 30,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [roleId],
          allowedReaderRoleIds: [],
        },
        congregationId,
        actorId,
      )
      await upsertTemplateServicePart(
        db,
        kindId,
        { name: 'Accueil', key: 'accueil', allowedRoleIds: [roleId] },
        congregationId,
        actorId,
      )

      const part = await db.templateItem.findFirstOrThrow({ where: { name: 'Discours' } })
      const duty = await db.templateItem.findFirstOrThrow({ where: { name: 'Accueil' } })
      const programme = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'programme' } })
      const dutiesTemplate = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'duty' } })
      // Filed on creation, in the kind's first template of their sort, with no old row.
      expect(part).toMatchObject({ templateId: kindId, scheduleTemplateId: programme.id, legacyPartId: null })
      expect(duty).toMatchObject({ templateId: kindId, scheduleTemplateId: dutiesTemplate.id, legacyServiceId: null })
      expect(await db.templateItemAllowedRole.count({ where: { itemId: part.id, slot: 'main', roleId } })).toBe(1)

      const { id: eventId } = await createProgrammeOnDay(
        db,
        { templateId: kindId, day: '2027-04-15' },
        { congregationId, timezone: 'Europe/Paris', actorId },
      )
      const eventPart = await db.item.findFirstOrThrow({ where: { eventId, templateItemId: part.id } })
      const eventDuty = await db.item.findFirstOrThrow({ where: { eventId, templateItemId: duty.id } })
      expect(eventPart.name).toBe('Discours')
      expect(eventDuty.name).toBe('Accueil')
      // The part's room (the main one) is copied with it, as the room twin of the template item holds it.
      expect(await db.itemRoom.count({ where: { itemId: eventPart.id } })).toBe(
        await db.templateItemRoom.count({ where: { templateItemId: part.id } }),
      )
    })
  })

  it('the room the editor chose wins over the defaults, and a rename or a move keeps it', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId } = fixture
      const { kindId } = await kindFixture(fixture)
      await upsertTemplatePart(
        db,
        kindId,
        {
          name: 'Discours',
          section: '',
          track: '',
          order: 1,
          durationMin: null,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [],
          allowedReaderRoleIds: [],
        },
        congregationId,
        actorId,
      )
      const part = await db.templateItem.findFirstOrThrow({ where: { name: 'Discours' } })
      const programme = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'programme' } })
      const main = await db.scheduleTemplateRoom.findFirstOrThrow({
        where: { scheduleTemplateId: programme.id, key: 'main' },
      })
      const added = await addTemplateRoom(db, programme.id, 'Salle 2', congregationId, actorId)
      if (added.outcome !== 'added') throw new Error('the room is not made')
      const roomNames = async () =>
        (await db.templateItemRoom.findMany({ where: { templateItemId: part.id }, include: { room: true } }))
          .map(row => row.room.name ?? row.room.key)
          .sort()

      // Held in the second room only: the main room comes with it, the defaults give no more.
      await upsertTemplatePart(
        db,
        kindId,
        {
          id: part.id,
          name: 'Discours',
          section: '',
          track: '',
          order: 1,
          durationMin: null,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [],
          allowedReaderRoleIds: [],
          roomIds: [added.id],
        },
        congregationId,
        actorId,
      )
      const chosen = await roomNames()
      expect(chosen).toEqual(['Salle 2', main.name ?? main.key].sort())

      // A rename or a move that gives no rooms leaves them as they are.
      await upsertTemplatePart(
        db,
        kindId,
        {
          id: part.id,
          name: 'Discours 2',
          section: 'Autre',
          track: '',
          order: 2,
          durationMin: null,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [],
          allowedReaderRoleIds: [],
        },
        congregationId,
        actorId,
      )
      expect(await roomNames()).toEqual(chosen)
    })
  })

  it('a duplicate of a schedule template copies its direct items with their roles and rooms; a deletion takes its own', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, actorId } = fixture
      const { kindId, roleId } = await kindFixture(fixture)
      await upsertTemplatePart(
        db,
        kindId,
        {
          name: 'Discours',
          section: 'Joyaux',
          track: '',
          order: 1,
          durationMin: 30,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [roleId],
          allowedReaderRoleIds: [],
        },
        congregationId,
        actorId,
      )
      const programme = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'programme' } })
      const added = await addTemplateRoom(db, programme.id, 'Salle 2', congregationId, actorId)
      if (added.outcome !== 'added') throw new Error('the room is not made')
      const part = await db.templateItem.findFirstOrThrow({ where: { name: 'Discours' } })
      await upsertTemplatePart(
        db,
        kindId,
        {
          id: part.id,
          name: 'Discours',
          section: 'Joyaux',
          track: '',
          order: 1,
          durationMin: 30,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [roleId],
          allowedReaderRoleIds: [],
          roomIds: [added.id],
        },
        congregationId,
        actorId,
      )

      const copy = await duplicateScheduleTemplate(db, programme.id, congregationId, actorId)
      if (copy == null) throw new Error('not duplicated')
      const copied = await db.templateItem.findMany({
        where: { scheduleTemplateId: copy.id },
        include: { allowedRoles: true, rooms: { include: { room: true } } },
      })
      expect(copied).toHaveLength(1)
      expect(copied[0]).toMatchObject({ name: 'Discours', section: 'Joyaux', templateId: null })
      expect(copied[0].allowedRoles.map(role => [role.roleId, role.slot])).toEqual([[roleId, 'main']])
      // Its rooms are the copy's own: the main room, and the one the source held the part in.
      expect(copied[0].rooms).toHaveLength(2)
      expect(copied[0].rooms.some(row => row.room.name === 'Salle 2')).toBe(true)

      await deleteScheduleTemplate(db, programme.id, congregationId, actorId)
      expect(await db.templateItem.count({ where: { scheduleTemplateId: programme.id } })).toBe(0)
      expect(await db.templateItem.count({ where: { scheduleTemplateId: copy.id } })).toBe(1)
    })
  })
})
