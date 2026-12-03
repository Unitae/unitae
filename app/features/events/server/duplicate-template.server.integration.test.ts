import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

const audited = vi.hoisted(() => [] as { metadata?: unknown }[])
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (entry: { metadata?: unknown }) => audited.push(entry),
}))

// « Dupliquer » takes a type's repetitions with it (user, 2026-12-03), without their people: naming them would publish
// and tell at once. Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { duplicateTemplate } = await import('./duplicate-template.server')
const { extendRecurringEvents } = await import('./recurring-events.server')

const TODAY = '2026-12-03'
const NOW = new Date('2026-12-03T09:00:00Z')

beforeEach(() => {
  audited.length = 0
})
afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `dup-rules-${process.pid}-${Date.now()}-${seq++}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: 'Europe/Paris' } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        result = await fn(tx, congregationId)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

describe('duplicateTemplate, on a type that comes back', () => {
  it('copies its repetitions in force and to come, from today, with their answers and without their people', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const actorId = (
        await tx.userAccount.create({ data: { email: `actor-${seq++}@test.invalid`, password: 'x', congregationId } })
      ).id
      const member = (await tx.member.create({ data: { firstname: 'A', lastname: 'DUBOIS', congregationId } })).id
      const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `p-${seq++}`, congregationId } })
      const place = await tx.eventKindField.create({
        data: { eventKindId: kind.id, name: 'Lieu', type: 'text', order: 1, congregationId },
      })
      const rule = (validFrom: string, validUntil: string | null, weekDay: number) =>
        tx.recurrenceRule.create({
          data: {
            eventKindId: kind.id,
            weekDay,
            startTime: '09:30',
            endTime: '11:00',
            name: `Jour ${weekDay}`,
            validFrom,
            validUntil,
            generatedUntil: '2027-02-03',
            fieldValues: { [place.id]: { value: 'Salle', memberId: null }, 999999: { value: 'x', memberId: null } },
            assignees: { 7: member },
            congregationId,
          },
        })
      await rule('2026-01-05', '2026-11-30', 1)
      await rule('2026-11-04', '2026-12-31', 3)
      await rule('2027-01-01', null, 4)
      const copy = await duplicateTemplate(tx, kind.id, congregationId, actorId, {
        today: TODAY,
        withRepetitions: true,
      })
      const copied = await tx.eventKindField.findFirst({ where: { eventKindId: copy?.id }, select: { id: true } })
      const rules = await tx.recurrenceRule.findMany({
        where: { eventKindId: copy?.id },
        orderBy: { weekDay: 'asc' },
        select: {
          weekDay: true,
          startTime: true,
          endTime: true,
          name: true,
          validFrom: true,
          validUntil: true,
          generatedUntil: true,
          fieldValues: true,
          assignees: true,
        },
      })
      const notices = await tx.notificationEvent.count({ where: { congregationId } })
      await extendRecurringEvents(tx, { congregationId, timeZone: 'Europe/Paris', now: NOW })
      const events = await tx.event.findMany({
        where: { templateId: copy?.id },
        orderBy: { startDate: 'asc' },
        select: { startDate: true, name: true },
      })
      const source = await tx.recurrenceRule.count({ where: { eventKindId: kind.id } })
      return { copied: copied?.id, rules, notices, events, source, repetitions: copy?.repetitions }
    })
    const values = { [String(o.copied)]: { value: 'Salle', memberId: null } }
    const same = { startTime: '09:30', endTime: '11:00', generatedUntil: null, fieldValues: values, assignees: {} }
    expect(o.rules).toEqual([
      { weekDay: 3, name: 'Jour 3', validFrom: TODAY, validUntil: '2026-12-31', ...same },
      { weekDay: 4, name: 'Jour 4', validFrom: '2027-01-01', validUntil: null, ...same },
    ])
    expect(o.notices).toBe(0)
    expect(o.events[0]).toEqual({ startDate: new Date('2026-12-09T08:30:00Z'), name: 'Jour 3' })
    expect(o.source).toBe(3)
    expect(o.repetitions).toBe(2)
    expect(audited).toMatchObject([{ metadata: { repetitions: 2 } }])
  })

  // For someone who could neither see nor stop them (user, 2026-12-03).
  it('copies none when asked not to', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const actorId = (
        await tx.userAccount.create({ data: { email: `actor-${seq++}@test.invalid`, password: 'x', congregationId } })
      ).id
      const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `p-${seq++}`, congregationId } })
      await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-04',
          congregationId,
        },
      })
      const copy = await duplicateTemplate(tx, kind.id, congregationId, actorId, {
        today: TODAY,
        withRepetitions: false,
      })
      return {
        repetitions: copy?.repetitions,
        rules: await tx.recurrenceRule.count({ where: { eventKindId: copy?.id } }),
      }
    })
    expect(o).toEqual({ repetitions: 0, rules: 0 })
  })

  // All from today: a new event starts from the hours of the one that started last, then of the last made (D77).
  it('keeps which one started last', async () => {
    const days = await inCongregation(async (tx, congregationId) => {
      const actorId = (
        await tx.userAccount.create({ data: { email: `actor-${seq++}@test.invalid`, password: 'x', congregationId } })
      ).id
      const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `p-${seq++}`, congregationId } })
      for (const [weekDay, validFrom] of [
        [5, '2026-11-20'],
        [2, '2026-11-04'],
      ] as const) {
        await tx.recurrenceRule.create({
          data: { eventKindId: kind.id, weekDay, startTime: '09:30', endTime: '11:00', validFrom, congregationId },
        })
      }
      const copy = await duplicateTemplate(tx, kind.id, congregationId, actorId, {
        today: TODAY,
        withRepetitions: true,
      })
      const rules = await tx.recurrenceRule.findMany({
        where: { eventKindId: copy?.id },
        orderBy: { id: 'asc' },
        select: { weekDay: true },
      })
      return rules.map(rule => rule.weekDay)
    })
    expect(days).toEqual([2, 5])
  })
})
