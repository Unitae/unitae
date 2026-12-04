import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// « Prochaine réunion » shows a congregation meeting: an event whose type is counted in attendance (user, 2026-11-30).
// An uncounted type (field service, an « Autre évènement »), a type lasting several days and an event without a type
// stay out of it; their assignments show in « Mes prochaines attributions ». Against the database, in a congregation of
// its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { getNextMeeting } = await import('./dashboard.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

const DAY = 86_400_000

async function inCongregation(fn: (db: TransactionClient, congregationId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `next-meeting-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await fn(tx as unknown as TransactionClient, congregationId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

/** A released event with no schedule, visible to members (D46), `inDays` from now. */
async function event(db: TransactionClient, congregationId: number, name: string, inDays: number, templateId?: number) {
  const startDate = new Date(Date.now() + inDays * DAY)
  return db.event.create({
    data: {
      name,
      startDate,
      endDate: new Date(startDate.getTime() + 2 * 3_600_000),
      status: 'released',
      congregationId,
      ...(templateId == null ? {} : { templateId }),
    },
  })
}

async function kind(db: TransactionClient, congregationId: number, key: string, data: object) {
  return (
    await db.eventTemplate.create({ data: { name: key, key: `${key}-${congregationId}`, congregationId, ...data } })
  ).id
}

describe('getNextMeeting: a congregation meeting only', () => {
  it('skips uncounted, whole-days and typeless events ahead of the next counted meeting', async () => {
    await inCongregation(async (db, congregationId) => {
      const fieldService = await kind(db, congregationId, 'field-service', { attendanceKind: 'none' })
      const cleaning = await kind(db, congregationId, 'cleaning', {
        attendanceKind: 'none',
        wholeDays: true,
        durationDays: 3,
      })
      const midweek = await kind(db, congregationId, 'midweek', { attendanceKind: 'midweek' })
      await event(db, congregationId, 'Prédication', 1, fieldService)
      await event(db, congregationId, 'Nettoyage', 2, cleaning)
      await event(db, congregationId, 'Sans type', 3)
      await event(db, congregationId, 'Réunion de semaine', 4, midweek)
      expect((await getNextMeeting(db, 0, congregationId, { prepares: true }))?.name).toBe('Réunion de semaine')
    })
  })

  it('shows a weekend meeting and one counted apart (the Mémorial) as meetings', async () => {
    for (const attendanceKind of ['weekend', 'separate']) {
      await inCongregation(async (db, congregationId) => {
        const counted = await kind(db, congregationId, attendanceKind, { attendanceKind })
        await event(db, congregationId, 'Réunion', 1, counted)
        expect((await getNextMeeting(db, 0, congregationId, { prepares: true }))?.name).toBe('Réunion')
      })
    }
  })

  it('shows nothing when no counted meeting is ahead', async () => {
    await inCongregation(async (db, congregationId) => {
      const fieldService = await kind(db, congregationId, 'field-service', { attendanceKind: 'none' })
      await event(db, congregationId, 'Prédication', 1, fieldService)
      await event(db, congregationId, 'Sans type', 2)
      expect(await getNextMeeting(db, 0, congregationId, { prepares: true })).toBeNull()
    })
  })
})
