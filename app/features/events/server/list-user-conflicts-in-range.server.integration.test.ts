import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

// An absent publisher sees the assignments their absence clashes with. Several of one meeting are listed in the
// programme's order — its parts, then its services — not in whatever order the table returns them.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const { listUserConflictsInRange } = await import('./list-user-conflicts-in-range.server')

const ts = Date.now()
const ids = { cong: 0, member: 0 }
const DAY = new Date('2027-03-16T18:00:00Z')

beforeAll(async () => {
  ids.cong = (
    await testDb.congregation.create({ data: { name: `Conflicts ${ts}`, slug: `conflicts-${ts}`, active: true } })
  ).id
  await withScope(ids.cong, async tx => {
    const congregationId = ids.cong
    ids.member = (await tx.member.create({ data: { firstname: 'Pierre', lastname: 'LEROY', congregationId } })).id
    // Each schedule's template names its own responsible: the programme's role held on an account, the duties' role
    // on a publisher record.
    const programmeRole = await tx.role.create({ data: { key: `prog-${ts}`, name: 'Programme', congregationId } })
    const dutyRole = await tx.role.create({ data: { key: `duty-${ts}`, name: 'Services', congregationId } })
    const account = await tx.userAccount.create({
      data: { email: `prog-${ts}@test.com`, password: 'x', firstname: 'Julien', lastname: 'GIRARD', congregationId },
    })
    await tx.userRoleAssignment.create({ data: { userId: account.id, roleId: programmeRole.id, congregationId } })
    const holder = await tx.member.create({ data: { firstname: 'Philippe', lastname: 'MARTIN', congregationId } })
    await tx.memberRoleAssignment.create({ data: { memberId: holder.id, roleId: dutyRole.id, congregationId } })
    const programmeTemplate = (
      await tx.scheduleTemplate.create({
        data: { name: 'programme', kind: 'programme', responsibleRoleId: programmeRole.id, congregationId },
      })
    ).id
    const dutyTemplate = (
      await tx.scheduleTemplate.create({
        data: { name: 'duty', kind: 'duty', responsibleRoleId: dutyRole.id, congregationId },
      })
    ).id

    // Created in an order the programme does not follow; each holds the member in a conflict.
    await writeFixtureEvent(
      tx as never,
      congregationId,
      { name: 'Réunion', startDate: DAY, endDate: DAY },
      {
        schedules: [
          { kind: 'programme', status: 'published', scheduleTemplateId: programmeTemplate },
          { kind: 'duty', status: 'published', scheduleTemplateId: dutyTemplate },
        ],
        items: [
          { name: 'Cantique de conclusion', order: 20, assigneeId: ids.member, hasConflict: true },
          { name: 'Lecture de la Bible', order: 10, assigneeId: ids.member, hasConflict: true },
          { name: 'Nettoyage', kind: 'duty', order: 5, assigneeId: ids.member, hasConflict: true },
          { name: 'Accueil', kind: 'duty', order: 0, assigneeId: ids.member, hasConflict: true },
        ],
      },
    )
  })
})

afterAll(async () => {
  if (ids.cong) {
    await withScope(ids.cong, async tx => {
      await tx.event.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.userRoleAssignment.deleteMany({})
      await tx.memberRoleAssignment.deleteMany({})
      await tx.userAccount.deleteMany({})
      await tx.role.deleteMany({})
      await tx.member.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: ids.cong } })
  }
  await testDb.$disconnect()
})

describe('listUserConflictsInRange', () => {
  it('lists one meeting’s clashing parts then services, each in the programme’s order', async () => {
    const conflicts = await withScope(ids.cong, tx =>
      listUserConflictsInRange(tx, ids.member, new Date('2027-03-15T00:00:00Z'), new Date('2027-03-17T00:00:00Z')),
    )

    expect(conflicts.map(conflict => conflict.assignmentName)).toEqual([
      'Lecture de la Bible',
      'Cantique de conclusion',
      'Accueil',
      'Nettoyage',
    ])
  })

  it('names, on each line, the holders of its own schedule template’s responsible', async () => {
    const conflicts = await withScope(ids.cong, tx =>
      listUserConflictsInRange(tx, ids.member, new Date('2027-03-15T00:00:00Z'), new Date('2027-03-17T00:00:00Z')),
    )

    expect(conflicts.map(conflict => [conflict.assignmentName, conflict.responsibleName])).toEqual([
      ['Lecture de la Bible', 'Julien GIRARD'],
      ['Cantique de conclusion', 'Julien GIRARD'],
      ['Accueil', 'Philippe MARTIN'],
      ['Nettoyage', 'Philippe MARTIN'],
    ])
  })
})
