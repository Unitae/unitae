import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// A duty held by a publisher group, or by free text, instead of a person (spec D13, D61): only where the duty allows
// it, never on a programme part, one holder at a time; giving it to a person, or freeing it, clears the other two. No
// absence and no cadence are checked for a group or a text (D24). A deleted group leaves the duty open. In a
// congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { assignServiceGroup, assignServiceText } = await import('./service-assignee.server')
const { assignServicePart, unassignServicePart } = await import('./event-part-assignments.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Fixture {
  db: TransactionClient
  congregationId: number
  /** Duties allowing a group and a text, one allowing neither, and a programme part. */
  open: number
  closed: number
  part: number
  groupId: number
  otherGroupId: number
  memberId: number
}

async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `svc-assignee-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const event = await tx.event.create({
        data: {
          name: 'Témoignage public',
          startDate: new Date('2027-03-06T08:00:00Z'),
          endDate: new Date('2027-03-07T18:00:00Z'),
          congregationId,
        },
      })
      const duties = await tx.schedule.create({
        data: { eventId: event.id, kind: 'duty', name: 'Points', status: 'draft', congregationId },
      })
      const programme = await tx.schedule.create({
        data: { eventId: event.id, kind: 'programme', name: 'Programme', status: 'draft', congregationId },
      })
      const item = (scheduleId: number, name: string, allows: boolean) =>
        tx.item
          .create({
            data: {
              eventId: event.id,
              scheduleId,
              name,
              allowsGroup: allows,
              allowsText: allows,
              congregationId,
            },
          })
          .then(row => row.id)
      const member = (firstname: string) =>
        tx.member.create({ data: { firstname, lastname: 'TEST', congregationId } }).then(row => row.id)
      const group = async (name: string) =>
        (
          await tx.publisherGroup.create({
            data: { name, adress: '', responsibleId: await member(`${name}-lead`), congregationId },
          })
        ).id
      await fn({
        db,
        congregationId,
        open: await item(duties.id, 'Confluence', true),
        closed: await item(duties.id, 'Accueil', false),
        part: await item(programme.id, 'Discours', true),
        groupId: await group('NORD'),
        otherGroupId: await group('SUD'),
        memberId: await member('Paul'),
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

const holderOf = (db: TransactionClient, id: number) =>
  db.item.findFirstOrThrow({
    where: { id },
    select: { assigneeId: true, assigneeGroupId: true, assigneeText: true, hasConflict: true },
  })

describe('assignServiceGroup and assignServiceText', () => {
  it('gives a duty that allows it to a group, then to a text, one holder at a time', async () => {
    await inCongregation(async ({ db, congregationId, open, groupId }) => {
      expect(await assignServiceGroup(db, open, groupId, congregationId)).toMatchObject({ previousAssigneeId: null })
      expect(await holderOf(db, open)).toEqual({
        assigneeId: null,
        assigneeGroupId: groupId,
        assigneeText: null,
        hasConflict: false,
      })
      await assignServiceText(db, open, '  Assemblée de Vénissieux  ', congregationId)
      expect(await holderOf(db, open)).toMatchObject({ assigneeGroupId: null, assigneeText: 'Assemblée de Vénissieux' })
    })
  })

  it('refuses a duty that does not allow it, a programme part, a blank text, and a group of another congregation', async () => {
    await inCongregation(async ({ db, congregationId, open, closed, part, groupId }) => {
      expect(await assignServiceGroup(db, closed, groupId, congregationId)).toHaveProperty('error')
      expect(await assignServiceText(db, closed, 'Vénissieux', congregationId)).toHaveProperty('error')
      expect(await assignServiceGroup(db, part, groupId, congregationId)).toHaveProperty('error')
      expect(await assignServiceText(db, open, '   ', congregationId)).toHaveProperty('error')
      expect(await assignServiceGroup(db, open, 2_000_000_000, congregationId)).toHaveProperty('error')
      expect(await holderOf(db, open)).toMatchObject({ assigneeGroupId: null, assigneeText: null })
    })
  })

  it('clears the group or the text when the duty goes to a person, or is freed', async () => {
    await inCongregation(async ({ db, congregationId, open, groupId, memberId }) => {
      await assignServiceGroup(db, open, groupId, congregationId)
      await assignServiceText(db, open, 'Vénissieux', congregationId)
      await unassignServicePart(db, open, congregationId)
      expect(await holderOf(db, open)).toMatchObject({ assigneeId: null, assigneeGroupId: null, assigneeText: null })
      await assignServiceGroup(db, open, groupId, congregationId)
      // Giving it to a person allowed by its roles clears the group.
      const role = await db.role.create({ data: { key: `r-${congregationId}`, name: 'r', congregationId } })
      await db.memberRoleAssignment.create({ data: { memberId, roleId: role.id, congregationId } })
      await db.itemAllowedRole.create({ data: { itemId: open, roleId: role.id, slot: 'main', congregationId } })
      expect(await assignServicePart(db, open, memberId, congregationId)).not.toHaveProperty('error')
      expect(await holderOf(db, open)).toMatchObject({ assigneeId: memberId, assigneeGroupId: null })
    })
  })

  it('reports the person a group replaces, and leaves the duty open when its group is deleted', async () => {
    await inCongregation(async ({ db, congregationId, open, otherGroupId, memberId }) => {
      await db.item.update({ where: { id: open }, data: { assigneeId: memberId } })
      expect(await assignServiceGroup(db, open, otherGroupId, congregationId)).toMatchObject({
        previousAssigneeId: memberId,
      })
      await db.publisherGroup.delete({ where: { id: otherGroupId } })
      expect(await holderOf(db, open)).toMatchObject({ assigneeId: null, assigneeGroupId: null, assigneeText: null })
    })
  })

  it('never holds two at once, whatever writes it (Item_assignee_check)', async () => {
    await inCongregation(async ({ db, open, groupId, memberId }) => {
      await expect(
        db.item.update({ where: { id: open }, data: { assigneeId: memberId, assigneeGroupId: groupId } }),
      ).rejects.toThrow()
    })
  })
})
