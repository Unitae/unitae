import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// From the repetition form on (plan 7d-2d), a meeting a repetition holds sits where its repetition says: Réglages'
// « Déplacer les évènements à venir », which follows the kind's day, leaves it there. Against the database, in a
// congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { countMeetingsToMove } = await import('./empty-meetings.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(fn: (db: TransactionClient, congregationId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `mover-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (
        await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: 'Europe/Paris' } })
      ).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await fn(tx as unknown as TransactionClient, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

// Monday 16 November 2026, 10:00 in Paris.
const NOW = new Date('2026-11-16T09:00:00Z')

describe('countMeetingsToMove, for meetings a repetition holds', () => {
  it('offers to move none of them when their kind moves to another day in Réglages, but still an unlinked one', async () => {
    await inCongregation(async (db, congregationId) => {
      // The kind now says Thursday; its repetition still says Tuesday 19:00.
      const kind = await db.eventTemplate.create({
        data: { name: 'Semaine', key: 'week', weekDay: 4, startTime: '19:00', endTime: '20:45', congregationId },
      })
      const rule = await db.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 2,
          startTime: '19:00',
          endTime: '20:45',
          validFrom: '2026-11-01',
          congregationId,
        },
      })
      const tuesday = (day: string) => ({
        startDate: new Date(`${day}T18:00:00Z`),
        endDate: new Date(`${day}T19:45:00Z`),
      })
      const meeting = { name: 'Semaine', templateId: kind.id, origin: 'job', status: 'draft', congregationId }
      await db.event.create({
        data: { ...meeting, recurrenceRuleId: rule.id, occurrenceDay: '2026-11-24', ...tuesday('2026-11-24') },
      })
      const ctx = { congregationId, timeZone: 'Europe/Paris', now: NOW }
      expect(await countMeetingsToMove(db, kind.id, ctx)).toBe(0)

      // An untouched meeting no repetition holds still follows its kind's day.
      await db.event.create({ data: { ...meeting, ...tuesday('2026-12-01') } })
      expect(await countMeetingsToMove(db, kind.id, ctx)).toBe(1)
    })
  })
})
