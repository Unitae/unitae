import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { exportAudiences } from './export-audiences.server'

// The archive's audiences (2.36): a line for each event, repetition and kind that is not for everyone. One whose audience
// is all gone has its line, listing nobody, and one holding rows without its mark too: a restore must not make either
// public. In a transaction rolled back.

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

describe('exportAudiences', () => {
  it('writes a line for each event, repetition and kind that is not for everyone', async () => {
    let read: unknown
    let expected: unknown
    try {
      await testDb.$transaction(async tx => {
        const stamp = `audiences-out-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const person = await tx.member.create({ data: { firstname: 'Luc', lastname: 'Petit', congregationId } })
        const group = await tx.publisherGroup.create({
          data: { name: 'Nord', adress: '', responsibleId: person.id, congregationId },
        })
        const role = await tx.role.create({ data: { key: stamp, congregationId } })
        const kind = await tx.eventTemplate.create({
          data: { name: 'Prédication', key: stamp, restricted: true, congregationId },
        })
        await tx.eventTemplate.create({ data: { name: 'Réunion', key: `${stamp}-all`, congregationId } })
        const rule = await tx.recurrenceRule.create({
          data: {
            eventKindId: kind.id,
            weekDay: 0,
            startTime: '09:30',
            endTime: '11:00',
            validFrom: '2027-01-01',
            restricted: true,
            congregationId,
          },
        })
        const event = (restricted: boolean) =>
          tx.event.create({
            data: {
              name: 'Prédication',
              startDate: new Date('2027-01-03T08:30:00Z'),
              endDate: new Date('2027-01-03T10:00:00Z'),
              templateId: kind.id,
              restricted,
              congregationId,
            },
          })
        const held = await event(true)
        const nobodyLeft = await event(true)
        const unmarked = await event(false)
        await event(false)
        await tx.eventAudience.createMany({
          data: [
            { eventKindId: kind.id, roleId: role.id, congregationId },
            { recurrenceRuleId: rule.id, groupId: group.id, congregationId },
            { eventId: held.id, groupId: group.id, congregationId },
            { eventId: held.id, memberId: person.id, congregationId },
            { eventId: unmarked.id, roleId: role.id, congregationId },
          ],
        })

        read = await exportAudiences(tx as unknown as TransactionClient, congregationId)
        expected = [
          { eventKindId: kind.id, groups: [], roles: [role.id], members: [] },
          { recurrenceRuleId: rule.id, groups: [group.id], roles: [], members: [] },
          { eventId: held.id, groups: [group.id], roles: [], members: [person.id] },
          { eventId: nobodyLeft.id, groups: [], roles: [], members: [] },
          { eventId: unmarked.id, groups: [], roles: [role.id], members: [] },
        ]
        throw new Rollback()
      })
    } catch (caught) {
      if (!(caught instanceof Rollback)) throw caught
    }
    expect(read).toEqual(expected)
  })
})
