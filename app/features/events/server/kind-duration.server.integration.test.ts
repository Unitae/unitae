import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// A kind's length (spec D14, D23, D59): a moment in the day, or whole days with a default number. A kind counted in
// attendance never lasts several days. Against the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('./seed-templates.server')
const { setKindDuration } = await import('./kind-duration.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(
  fn: (fixture: { db: TransactionClient; congregationId: number; actorId: number }) => Promise<void>,
) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `kind-days-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const actorId = (
        await tx.userAccount.create({ data: { email: `a-${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      await seedDefaultTemplates(db, congregationId, 'fr')
      await fn({ db, congregationId, actorId })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

const TODAY = '2026-12-02'

const kindOf = (db: TransactionClient, key: string) => db.eventTemplate.findFirstOrThrow({ where: { key } })

describe('setKindDuration', () => {
  it('makes a kind last whole days, then a moment again, and logs each change', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const memorial = await kindOf(db, 'memorial')
      await db.eventTemplate.update({ where: { id: memorial.id }, data: { attendanceKind: 'none' } })
      expect(
        await setKindDuration(
          db,
          memorial.id,
          { wholeDays: true, durationDays: 3 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: true })
      expect(await kindOf(db, 'memorial')).toMatchObject({ wholeDays: true, durationDays: 3 })
      expect(
        await setKindDuration(
          db,
          memorial.id,
          { wholeDays: false, durationDays: 3 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: true })
      // A moment in the day is one day.
      expect(await kindOf(db, 'memorial')).toMatchObject({ wholeDays: false, durationDays: 1 })
      const logged = await db.auditLog.findMany({
        where: { congregationId, entityType: 'EventTemplate', entityId: memorial.id },
        orderBy: { id: 'asc' },
        select: { metadata: true },
      })
      expect(logged.map(row => JSON.parse(String(row.metadata)))).toEqual([
        { duration: { from: { wholeDays: false, durationDays: 1 }, to: { wholeDays: true, durationDays: 3 } } },
        { duration: { from: { wholeDays: true, durationDays: 3 }, to: { wholeDays: false, durationDays: 1 } } },
      ])
    })
  })

  it('refuses several days to a kind counted in attendance (D23), changing nothing', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const midweek = await kindOf(db, 'midweek-meeting')
      expect(
        await setKindDuration(
          db,
          midweek.id,
          { wholeDays: true, durationDays: 2 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: false, reason: 'counted' })
      // One whole day stays allowed: it is not several days.
      expect(
        await setKindDuration(
          db,
          midweek.id,
          { wholeDays: true, durationDays: 1 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: true })
      expect(await kindOf(db, 'midweek-meeting')).toMatchObject({ wholeDays: true, durationDays: 1 })
    })
  })

  it('refuses a number of days out of range, and any length on a built-in kind', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const memorial = await kindOf(db, 'memorial')
      await db.eventTemplate.update({ where: { id: memorial.id }, data: { attendanceKind: 'none' } })
      for (const durationDays of [0, 32]) {
        expect(
          await setKindDuration(
            db,
            memorial.id,
            { wholeDays: true, durationDays },
            { congregationId, actorId, today: TODAY },
          ),
        ).toEqual({ ok: false, reason: 'days' })
      }
      const freeform = await kindOf(db, 'freeform')
      expect(
        await setKindDuration(
          db,
          freeform.id,
          { wholeDays: true, durationDays: 2 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: false, reason: 'system' })
    })
  })

  it('writes and logs nothing when the length is the one saved, and is null for another congregation’s kind', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const midweek = await kindOf(db, 'midweek-meeting')
      expect(
        await setKindDuration(
          db,
          midweek.id,
          { wholeDays: false, durationDays: 1 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: true })
      expect(await db.auditLog.count({ where: { congregationId, entityType: 'EventTemplate' } })).toBe(0)
      // A real kind of another congregation, made under its own scope, then asked for under this one.
      const other = (
        await db.congregation.create({
          data: { name: `o-${congregationId}`, slug: `o-${congregationId}`, active: true },
        })
      ).id
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(other)}'`)
      const foreign = await db.eventTemplate.create({
        data: { name: 'Autre', key: `other-${other}`, congregationId: other },
      })
      await db.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      expect(
        await setKindDuration(
          db,
          foreign.id,
          { wholeDays: true, durationDays: 3 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toBeNull()
    })
  })

  // A type that comes back every week fits in its week (user, 2026-11-30): at most 7 days.
  it('refuses more than 7 days to a type with a repetition in force or to come, never to another', async () => {
    await inCongregation(async ({ db, congregationId, actorId }) => {
      const weekly = await db.eventTemplate.create({
        data: { name: 'Nettoyage', key: `cleaning-${congregationId}`, congregationId },
      })
      const repeat = (eventKindId: number, validFrom: string, validUntil: string | null) =>
        db.recurrenceRule.create({
          data: { eventKindId, weekDay: 1, startTime: '', endTime: '', validFrom, validUntil, congregationId },
        })
      await repeat(weekly.id, '2027-01-04', null)
      expect(
        await setKindDuration(
          db,
          weekly.id,
          { wholeDays: true, durationDays: 8 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: false, reason: 'week' })
      expect(
        await setKindDuration(
          db,
          weekly.id,
          { wholeDays: true, durationDays: 7 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: true })
      const oneOff = await db.eventTemplate.create({
        data: { name: 'Congrès', key: `convention-${congregationId}`, congregationId },
      })
      // It came back once; no more.
      await repeat(oneOff.id, '2026-01-05', '2026-06-29')
      expect(
        await setKindDuration(
          db,
          oneOff.id,
          { wholeDays: true, durationDays: 10 },
          { congregationId, actorId, today: TODAY },
        ),
      ).toEqual({ ok: true })
    })
  })
})
