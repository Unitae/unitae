import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: () => {},
}))

// The demo's new kinds written as the seed writes them (plan 7f): every recurrence there, conductors and « Pour qui »
// as planned, groups and texts where their duty allows them, schedules published with their events, nobody told, and
// the seed's cleaning leaving nothing behind. Committed, as the writer runs the job in a transaction of its own.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 4,
    connectionTimeoutMillis: 5000,
  }),
})

const { writeNewKinds } = await import('./write-kinds')
const { cleanCongregationData } = await import('./seed-demo')
const { seedBuiltInRoles } = await import('~/shared/domain/setup.server')

afterAll(async () => {
  await testDb.$disconnect()
})

describe('writeNewKinds', () => {
  it('writes the three kinds, their recurrences and events, and the seed’s cleaning takes them all back', async () => {
    const stamp = `demo-kinds-${process.pid}-${Date.now()}`
    const { id: congregationId } = await testDb.congregation.create({
      data: { name: stamp, slug: stamp, active: true, timezone: 'Europe/Paris' },
    })
    try {
      await seedBuiltInRoles(testDb as never, congregationId)
      for (const key of ['coordinateur-nettoyage', 'tpl']) {
        await testDb.role.create({ data: { key, name: key, congregationId } })
      }
      const member = async (lastname: string) =>
        (await testDb.member.create({ data: { firstname: 'A', lastname, isMale: true, congregationId } })).id
      const members = [await member('DUBOIS'), await member('GARCIA'), await member('MOREAU'), await member('GIRARD')]
      const group = async (name: string, responsibleId: number) =>
        (await testDb.publisherGroup.create({ data: { name, adress: '', responsibleId, congregationId } })).id
      const groupIds = [await group('Nord', members[2] as number), await group('Sud', members[3] as number)]
      const { id: actorId } = await testDb.userAccount.create({
        data: { email: `${stamp}@test.invalid`, password: 'x', congregationId },
      })
      const plan = {
        fieldService: [
          {
            weekDay: 2,
            start: '09:30',
            end: '11:00',
            place: 'Salle du Royaume',
            format: 'Sur place' as const,
            conductor: 0,
            group: null,
          },
          {
            weekDay: 3,
            start: '17:45',
            end: '18:45',
            place: 'Zoom',
            format: 'Visioconférence' as const,
            conductor: 1,
            group: null,
          },
          {
            weekDay: 0,
            start: '09:30',
            end: '11:00',
            place: 'Chez la famille MOREAU',
            format: 'Sur place' as const,
            conductor: 2,
            group: 0,
          },
          {
            weekDay: 0,
            start: '09:30',
            end: '11:00',
            place: 'Chez la famille GIRARD',
            format: 'Sur place' as const,
            conductor: 3,
            group: 1,
          },
        ],
      }
      const { kinds, created } = await writeNewKinds(testDb, plan, {
        congregationId,
        actorId,
        timeZone: 'Europe/Paris',
        now: new Date(),
        members,
        groupIds,
        neighbour: 'Montreuil',
      })

      const rules = await testDb.recurrenceRule.findMany({
        where: { congregationId },
        select: { eventKindId: true, restricted: true, assignees: true, audience: { select: { groupId: true } } },
      })
      expect(rules.filter(rule => rule.eventKindId === kinds.fieldService)).toHaveLength(4)
      expect(rules.filter(rule => rule.eventKindId !== kinds.fieldService)).toHaveLength(2)
      const byGroup = rules.filter(rule => rule.restricted)
      expect(byGroup.map(rule => rule.audience.map(row => row.groupId)).sort()).toEqual([[groupIds[0]], [groupIds[1]]])

      const events = await testDb.event.findMany({
        where: { congregationId },
        select: {
          templateId: true,
          status: true,
          restricted: true,
          schedules: { select: { status: true } },
          items: { select: { assigneeId: true, assigneeGroupId: true, assigneeText: true } },
        },
      })
      expect(events).toHaveLength(created)
      const of = (kindId: number) => events.filter(event => event.templateId === kindId)
      expect(of(kinds.fieldService).length).toBeGreaterThan(0)
      // Each meeting its conductor; those of a group for that group alone.
      for (const event of of(kinds.fieldService)) {
        expect(event.items.map(item => item.assigneeId).every(id => id != null && members.includes(id))).toBe(true)
      }
      expect(of(kinds.fieldService).filter(event => event.restricted).length).toBeGreaterThan(0)
      // Cleaning by a group, witnessing by groups or the neighbours' text; published with their events.
      for (const event of [...of(kinds.cleaning), ...of(kinds.witnessing)]) {
        expect(event.status).toBe('released')
        expect(event.schedules.every(schedule => schedule.status === 'published')).toBe(true)
        for (const item of event.items) {
          expect(item.assigneeGroupId != null || item.assigneeText === 'Assemblée de Montreuil').toBe(true)
        }
      }
      for (const event of of(kinds.cleaning)) {
        expect(event.items.every(item => item.assigneeGroupId != null && groupIds.includes(item.assigneeGroupId))).toBe(
          true,
        )
      }
      expect(await testDb.notificationEvent.count({ where: { congregationId } })).toBe(0)

      await cleanCongregationData(testDb, congregationId)
      expect(await testDb.templateItem.count({ where: { congregationId } })).toBe(0)
      expect(await testDb.recurrenceRule.count({ where: { congregationId } })).toBe(0)
      expect(await testDb.eventTemplate.count({ where: { congregationId } })).toBe(0)
    } finally {
      await cleanCongregationData(testDb, congregationId)
      await testDb.role.deleteMany({ where: { congregationId } })
      await testDb.congregation.delete({ where: { id: congregationId } })
    }
  })
})
