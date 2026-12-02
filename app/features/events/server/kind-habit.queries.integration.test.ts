import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { kindComesBack, kindHabits } from './kind-habit.queries'

// A kind has no day or hours of its own (D58, D77): its repetitions say them. Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}
const TODAY = '2026-12-02'

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `kind-habit-${process.pid}-${Date.now()}-${seq++}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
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

const kind = async (tx: Tx, congregationId: number) =>
  // Hours of its own, as an older one holds: never read.
  (
    await tx.eventTemplate.create({
      data: { name: 'Type', key: `h-${seq++}`, weekDay: 5, startTime: '06:00', endTime: '07:00', congregationId },
    })
  ).id

const rule = (tx: Tx, congregationId: number, eventKindId: number, of: object = {}) =>
  tx.recurrenceRule.create({
    data: {
      eventKindId,
      weekDay: 4,
      startTime: '19:00',
      endTime: '20:45',
      validFrom: '2026-09-01',
      congregationId,
      ...of,
    },
  })

describe('kindHabits', () => {
  it('reads each kind’s own repetitions, and gives one to a kind with none', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const [weekly, none] = [await kind(tx, congregationId), await kind(tx, congregationId)]
      await rule(tx, congregationId, weekly)
      const habits = await kindHabits(tx, [weekly, none], { congregationId, today: TODAY })
      const others = await kindHabits(tx, [weekly], { congregationId: congregationId + 1_000_000, today: TODAY })
      return { weekly: habits.get(weekly), none: habits.get(none), foreign: others.get(weekly) }
    })
    expect(o.weekly).toEqual({ count: 1, usualDay: 4, latestDay: 4, startTime: '19:00', endTime: '20:45' })
    const unrepeated = { count: 0, usualDay: null, latestDay: null, startTime: '19:00', endTime: '21:00' }
    expect(o.none).toEqual(unrepeated)
    expect(o.foreign).toEqual(unrepeated)
  })
})

describe('kindComesBack', () => {
  it('is so while some repetition is in force or to come, and no longer once all have ended', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const [open, toCome, ended, none] = [
        await kind(tx, congregationId),
        await kind(tx, congregationId),
        await kind(tx, congregationId),
        await kind(tx, congregationId),
      ]
      await rule(tx, congregationId, open, { validUntil: TODAY })
      await rule(tx, congregationId, toCome, { validFrom: '2027-01-04' })
      await rule(tx, congregationId, ended, { validUntil: '2026-12-01' })
      const comes = (id: number) => kindComesBack(tx, id, { congregationId, today: TODAY })
      return [await comes(open), await comes(toCome), await comes(ended), await comes(none)]
    })
    expect(o).toEqual([true, true, false, false])
  })
})
