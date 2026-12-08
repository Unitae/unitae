import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// A repetition's format reaches each event the recurring-events job makes, as its name does: copied on creation, under
// the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { extendRecurringEvents } = await import('./recurring-events.server')

const PARIS = 'Europe/Paris'
// Monday 30 November 2026, 10:00 in Paris.
const NOW = new Date('2026-11-30T09:00:00Z')

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `event-format-${process.pid}-${Date.now()}-${seq++}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: PARIS } })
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

describe('the recurring-events job, the format of a repetition', () => {
  it('copies the repetition’s format onto each event it creates', async () => {
    const formats = await inCongregation(async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `fmt-${seq++}`, congregationId } })
      const rule = await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-04',
          format: 'Hybrid',
          congregationId,
        },
      })
      await extendRecurringEvents(tx, { congregationId, timeZone: PARIS, now: NOW })
      const made = await tx.event.findMany({ where: { recurrenceRuleId: rule.id }, select: { format: true } })
      return made.map(event => event.format)
    })
    expect(formats.length).toBeGreaterThan(0)
    expect(new Set(formats)).toEqual(new Set(['Hybrid']))
  })

  it('leaves the format of the events it creates unset when its repetition has none', async () => {
    const formats = await inCongregation(async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `fmt-${seq++}`, congregationId } })
      const rule = await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-04',
          congregationId,
        },
      })
      await extendRecurringEvents(tx, { congregationId, timeZone: PARIS, now: NOW })
      const made = await tx.event.findMany({ where: { recurrenceRuleId: rule.id }, select: { format: true } })
      return made.map(event => event.format)
    })
    expect(formats.length).toBeGreaterThan(0)
    expect(formats.every(format => format === null)).toBe(true)
  })
})
