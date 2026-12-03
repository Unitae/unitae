import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// A duty held by a publisher group, or by free text, instead of a person (spec D13, D61): only where the duty allows
// that one, never on a programme part, one holder at a time; giving it to a person, or freeing it, clears the other
// two, and every writer reports who held it before. No absence and no cadence are checked for a group or a text (D24).
// A deleted group leaves the duty open. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { assignServiceGroup, assignServiceText, giveDuty } = await import('./service-assignee.server')
const { PROGRAMME_ASSIGNMENT_ERRORS } = await import('./event-part.policy')
const { ASSIGNEE_TEXT_MAX } = await import('~/features/events/model/assignee-text')
const { assignServicePart, unassignServicePart } = await import('./event-part-assignments.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Fixture {
  db: TransactionClient
  congregationId: number
  /** A duty allowing a group only, one allowing a text only, one allowing neither, and a programme part allowing both. */
  groupOnly: number
  textOnly: number
  /** A duty allowing both. */
  both: number
  closed: number
  part: number
  groupId: number
  otherGroupId: number
  /** A group of another congregation, made under that congregation's scope. */
  foreignGroupId: number
  memberId: number
  /** A real account: who asks. */
  actorId: number
}
const ASSIGNEE_CHECK = /Item_assignee_check/

async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `svc-assignee-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const scope = (id: number) => tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(id)}'`)
      // A group of another congregation, made under its own scope, then back to ours.
      const otherId = (await tx.congregation.create({ data: { name: `${stamp}-o`, slug: `${stamp}-o`, active: true } }))
        .id
      await scope(otherId)
      const foreignLead = await tx.member.create({
        data: { firstname: 'Lead', lastname: 'O', congregationId: otherId },
      })
      const foreignGroupId = (
        await tx.publisherGroup.create({
          data: { name: 'EST', adress: '', responsibleId: foreignLead.id, congregationId: otherId },
        })
      ).id
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await scope(congregationId)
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
      const item = (scheduleId: number, name: string, allowsGroup: boolean, allowsText: boolean) =>
        tx.item
          .create({ data: { eventId: event.id, scheduleId, name, allowsGroup, allowsText, congregationId } })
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
        groupOnly: await item(duties.id, 'Confluence', true, false),
        textOnly: await item(duties.id, 'Marché', false, true),
        both: await item(duties.id, 'Gare', true, true),
        closed: await item(duties.id, 'Accueil', false, false),
        part: await item(programme.id, 'Discours', true, true),
        groupId: await group('NORD'),
        otherGroupId: await group('SUD'),
        foreignGroupId,
        memberId: await member('Paul'),
        actorId: (await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } }))
          .id,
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

const NOBODY = { assigneeId: null, assigneeGroupId: null, assigneeText: null }

/** Lets the member hold the duty through a role its slot allows. */
async function allowPerson(db: TransactionClient, itemId: number, memberId: number, congregationId: number) {
  const role = await db.role.create({ data: { key: `r-${itemId}`, name: 'r', congregationId } })
  await db.memberRoleAssignment.create({ data: { memberId, roleId: role.id, congregationId } })
  await db.itemAllowedRole.create({ data: { itemId, roleId: role.id, slot: 'main', congregationId } })
}

describe('assignServiceGroup and assignServiceText', () => {
  it('gives a duty to a group where it allows a group, and to a text where it allows a text', async () => {
    await inCongregation(async ({ db, congregationId, groupOnly, textOnly, groupId, actorId }) => {
      expect(await assignServiceGroup(db, groupOnly, groupId, congregationId, actorId)).toMatchObject({
        previousAssigneeId: null,
        previous: NOBODY,
      })
      expect(await holderOf(db, groupOnly)).toEqual({ ...NOBODY, assigneeGroupId: groupId, hasConflict: false })
      await assignServiceText(db, textOnly, '  Assemblée\u200B de Vénissieux  ', congregationId, actorId)
      expect(await holderOf(db, textOnly)).toEqual({
        ...NOBODY,
        assigneeText: 'Assemblée de Vénissieux',
        hasConflict: false,
      })
    })
  })

  it('refuses each with its own message, writing nothing', async () => {
    await inCongregation(
      async ({ db, congregationId, groupOnly, textOnly, closed, part, groupId, foreignGroupId, actorId }) => {
        const refusals: [Promise<unknown>, string][] = [
          [
            assignServiceGroup(db, textOnly, groupId, congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.groupNotAllowed,
          ],
          [
            assignServiceText(db, groupOnly, 'Vénissieux', congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.textNotAllowed,
          ],
          [
            assignServiceGroup(db, closed, groupId, congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.groupNotAllowed,
          ],
          [
            assignServiceText(db, closed, 'Vénissieux', congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.textNotAllowed,
          ],
          [
            assignServiceGroup(db, part, groupId, congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.assignmentNotFound,
          ],
          [
            assignServiceText(db, part, 'Vénissieux', congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.assignmentNotFound,
          ],
          [
            assignServiceText(db, textOnly, ' \u200B ', congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.textRequired,
          ],
          [
            assignServiceText(db, textOnly, 'x'.repeat(ASSIGNEE_TEXT_MAX + 1), congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.textTooLong,
          ],
          [
            assignServiceGroup(db, groupOnly, foreignGroupId, congregationId, actorId),
            PROGRAMME_ASSIGNMENT_ERRORS.groupNotFound,
          ],
        ]
        for (const [outcome, message] of refusals) expect(await outcome).toEqual({ error: message })
        for (const id of [groupOnly, textOnly, closed, part]) {
          expect(await holderOf(db, id)).toEqual({ ...NOBODY, hasConflict: false })
        }
      },
    )
  })

  it('takes a text of exactly the longest length, as written', async () => {
    await inCongregation(async ({ db, congregationId, textOnly, actorId }) => {
      const longest = 'x'.repeat(ASSIGNEE_TEXT_MAX)
      expect(await assignServiceText(db, textOnly, longest, congregationId, actorId)).not.toHaveProperty('error')
      expect((await holderOf(db, textOnly)).assigneeText).toBe(longest)
    })
  })

  it('reports the person a group replaces and clears their conflict, and the duty opens when its group is deleted', async () => {
    await inCongregation(async ({ db, congregationId, groupOnly, otherGroupId, memberId, actorId }) => {
      await db.item.update({ where: { id: groupOnly }, data: { assigneeId: memberId, hasConflict: true } })
      expect(await assignServiceGroup(db, groupOnly, otherGroupId, congregationId, actorId)).toMatchObject({
        previousAssigneeId: memberId,
        previous: { ...NOBODY, assigneeId: memberId },
      })
      expect(await holderOf(db, groupOnly)).toEqual({ ...NOBODY, assigneeGroupId: otherGroupId, hasConflict: false })
      await db.publisherGroup.delete({ where: { id: otherGroupId } })
      expect(await holderOf(db, groupOnly)).toEqual({ ...NOBODY, hasConflict: false })
    })
  })
})

describe('switching a duty between holders', () => {
  it('goes person → text → group → text on a duty allowing both, one holder at a time, reporting each', async () => {
    await inCongregation(async ({ db, congregationId, both, groupId, memberId, actorId }) => {
      await db.item.update({ where: { id: both }, data: { assigneeId: memberId, hasConflict: true } })
      const steps: [() => Promise<unknown>, object, object][] = [
        [
          () => assignServiceText(db, both, 'Vénissieux', congregationId, actorId),
          { ...NOBODY, assigneeText: 'Vénissieux', hasConflict: false },
          { ...NOBODY, assigneeId: memberId },
        ],
        [
          () => assignServiceGroup(db, both, groupId, congregationId, actorId),
          { ...NOBODY, assigneeGroupId: groupId, hasConflict: false },
          { ...NOBODY, assigneeText: 'Vénissieux' },
        ],
        [
          () => assignServiceText(db, both, 'Saint-Fons', congregationId, actorId),
          { ...NOBODY, assigneeText: 'Saint-Fons', hasConflict: false },
          { ...NOBODY, assigneeGroupId: groupId },
        ],
      ]
      for (const [write, holder, previous] of steps) {
        expect(await write()).toMatchObject({ previous })
        expect(await holderOf(db, both)).toEqual(holder)
      }
    })
  })
})

describe('the person writers and a group or text holder', () => {
  it('frees a duty a group holds, reporting the group', async () => {
    await inCongregation(async ({ db, congregationId, groupOnly, groupId, actorId }) => {
      await assignServiceGroup(db, groupOnly, groupId, congregationId, actorId)
      expect(await unassignServicePart(db, groupOnly, congregationId)).toMatchObject({
        previous: { ...NOBODY, assigneeGroupId: groupId },
      })
      expect(await holderOf(db, groupOnly)).toEqual({ ...NOBODY, hasConflict: false })
    })
  })

  it('gives a duty a text holds to a person, clearing the text and reporting it', async () => {
    await inCongregation(async ({ db, congregationId, textOnly, memberId, actorId }) => {
      await assignServiceText(db, textOnly, 'Vénissieux', congregationId, actorId)
      await allowPerson(db, textOnly, memberId, congregationId)
      expect(await assignServicePart(db, textOnly, memberId, congregationId)).toMatchObject({
        previous: { ...NOBODY, assigneeText: 'Vénissieux' },
      })
      expect(await holderOf(db, textOnly)).toMatchObject({ ...NOBODY, assigneeId: memberId })
    })
  })

  it('gives a duty a group holds to a person, clearing the group', async () => {
    await inCongregation(async ({ db, congregationId, groupOnly, groupId, memberId, actorId }) => {
      await assignServiceGroup(db, groupOnly, groupId, congregationId, actorId)
      await allowPerson(db, groupOnly, memberId, congregationId)
      expect(await assignServicePart(db, groupOnly, memberId, congregationId)).not.toHaveProperty('error')
      expect(await holderOf(db, groupOnly)).toMatchObject({ ...NOBODY, assigneeId: memberId })
    })
  })
})

describe('Item_assignee_check', () => {
  it('refuses two holders at once, whatever writes them', async () => {
    await inCongregation(async ({ db, groupOnly, groupId, memberId }) => {
      const both = [
        { assigneeId: memberId, assigneeGroupId: groupId },
        { assigneeId: memberId, assigneeText: 'Vénissieux' },
        { assigneeGroupId: groupId, assigneeText: 'Vénissieux' },
      ]
      // Each in a savepoint: a refused write aborts the transaction it runs in.
      for (const data of both) {
        await db.$executeRawUnsafe('SAVEPOINT holders')
        await expect(db.item.update({ where: { id: groupOnly }, data })).rejects.toThrow(ASSIGNEE_CHECK)
        await db.$executeRawUnsafe('ROLLBACK TO SAVEPOINT holders')
      }
    })
  })
})

describe('giveDuty', () => {
  const holderOf = (f: Fixture, id: number) =>
    f.db.item.findUniqueOrThrow({
      where: { id },
      select: { assigneeId: true, assigneeGroupId: true, assigneeText: true },
    })

  it('gives a duty to a person, a group, a text, then nobody', async () => {
    await inCongregation(async f => {
      await allowPerson(f.db, f.both, f.memberId, f.congregationId)
      const give = async (holder: Parameters<typeof giveDuty>[2]) => {
        const outcome = await giveDuty(f.db, f.both, holder, f.congregationId, f.actorId)
        return 'error' in outcome ? outcome.error : holderOf(f, f.both)
      }
      const none = { assigneeId: null, assigneeGroupId: null, assigneeText: null }
      expect(await give({ kind: 'person', id: f.memberId })).toEqual({ ...none, assigneeId: f.memberId })
      expect(await give({ kind: 'group', id: f.groupId })).toEqual({ ...none, assigneeGroupId: f.groupId })
      expect(await give({ kind: 'text', text: 'Mairie' })).toEqual({ ...none, assigneeText: 'Mairie' })
      expect(await give({ kind: 'text', text: '  ' })).toBe(PROGRAMME_ASSIGNMENT_ERRORS.textRequired)
      expect(await give({ kind: 'none' })).toEqual(none)
    })
  })

  // What a duty allows may change after it was given (D61): saving its form as it is changes nothing.
  it('keeps a group or a text the duty no longer allows, and gives it no other', async () => {
    await inCongregation(async f => {
      const give = (holder: Parameters<typeof giveDuty>[2]) =>
        giveDuty(f.db, f.both, holder, f.congregationId, f.actorId)
      const forbid = () => f.db.item.update({ where: { id: f.both }, data: { allowsGroup: false, allowsText: false } })
      await give({ kind: 'group', id: f.groupId })
      await forbid()
      expect(await give({ kind: 'group', id: f.groupId })).not.toHaveProperty('error')
      expect(await give({ kind: 'group', id: f.otherGroupId })).toEqual({
        error: PROGRAMME_ASSIGNMENT_ERRORS.groupNotAllowed,
      })
      expect(await holderOf(f, f.both)).toMatchObject({ assigneeGroupId: f.groupId })
      await f.db.item.update({ where: { id: f.both }, data: { allowsText: true } })
      await give({ kind: 'text', text: 'Mairie' })
      await forbid()
      expect(await give({ kind: 'text', text: 'Mairie ' })).not.toHaveProperty('error')
      expect(await give({ kind: 'text', text: 'Assemblée' })).toEqual({
        error: PROGRAMME_ASSIGNMENT_ERRORS.textNotAllowed,
      })
    })
  })
})
