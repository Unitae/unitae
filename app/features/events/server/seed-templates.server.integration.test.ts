import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { dayOf } from '~/shared/utils/calendar-day'

// A new congregation's two meetings repeat from their first day (8a-3a): each gets its repetition when it is seeded,
// at its weekday and hours, from today in the congregation's own zone. The job no longer reads a kind's own weekday to
// give it one. The other seeded kinds repeat nothing. In a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('./seed-templates.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

it('gives the midweek and weekend meetings their repetition from today, and the other kinds none', async () => {
  const zone = 'Pacific/Auckland'
  let read: unknown
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `seed-rules-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: zone } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        await seedDefaultTemplates(tx, congregationId, 'fr')
        read = await tx.recurrenceRule.findMany({
          orderBy: { weekDay: 'asc' },
          select: {
            eventKind: { select: { key: true } },
            weekDay: true,
            startTime: true,
            endTime: true,
            validFrom: true,
            validUntil: true,
            generatedUntil: true,
          },
        })
        throw new Rollback()
      },
      { timeout: 20_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  const today = dayOf(new Date(), zone)
  expect(read).toEqual([
    {
      eventKind: { key: 'midweek-meeting' },
      weekDay: 2,
      startTime: '19:00',
      endTime: '20:45',
      validFrom: today,
      validUntil: null,
      generatedUntil: null,
    },
    {
      eventKind: { key: 'weekend-meeting' },
      weekDay: 6,
      startTime: '10:00',
      endTime: '11:45',
      validFrom: today,
      validUntil: null,
      generatedUntil: null,
    },
  ])
})
