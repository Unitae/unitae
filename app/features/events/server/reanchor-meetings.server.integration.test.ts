import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// A change of the congregation's time zone (user, 2026-11-30): every event of whole days not yet over (under way too)
// keeps its days in the new zone, prepared or made by hand too; past events and events with counts stay as they are.
// Against the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { reanchorEmptyMeetings } = await import('./reanchor-meetings.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

async function inCongregation(fn: (fixture: { db: TransactionClient; congregationId: number }) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `reanchor-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      await fn({ db: tx as unknown as TransactionClient, congregationId })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

// Monday 16 November 2026, in Paris; the congregation is in fact in Réunion (UTC+4).
const NOW = new Date('2026-11-16T01:00:00Z')
// Monday 7 to Wednesday 9 December 2026, whole days in Paris.
const PARIS_DAYS = {
  allDay: true,
  startDate: new Date('2026-12-06T23:00:00Z'),
  endDate: new Date('2026-12-09T22:59:00Z'),
}
// The same days in Réunion.
const REUNION_DAYS = { startDate: new Date('2026-12-06T20:00:00Z'), endDate: new Date('2026-12-09T19:59:00Z') }

describe('reanchorEmptyMeetings, for events of whole days', () => {
  it('keeps every event of whole days not yet over on its days, never a past one or one with counts', async () => {
    await inCongregation(async ({ db, congregationId }) => {
      const kind = await db.eventTemplate.create({
        data: {
          name: 'Nettoyage',
          key: `cleaning-${congregationId}`,
          wholeDays: true,
          durationDays: 3,
          congregationId,
        },
      })
      const event = (name: string, origin: string, dates: object) =>
        db.event.create({ data: { name, origin, templateId: kind.id, congregationId, ...PARIS_DAYS, ...dates } })
      const empty = await event('Vide', 'job', {})
      const prepared = await event('Préparé', 'job', {})
      const preparedSchedule = await db.schedule.create({
        data: { eventId: prepared.id, kind: 'programme', key: 'programme', order: 0, congregationId },
      })
      await db.item.create({
        data: { eventId: prepared.id, scheduleId: preparedSchedule.id, congregationId, name: 'Responsable' },
      })
      // Made by hand and stretched past its type's days (D59): it keeps its own days.
      const handMade = await event('À la main', 'manual', { endDate: new Date('2026-12-10T22:59:00Z') })
      const past = await event('Passé', 'manual', {
        startDate: new Date('2026-11-01T23:00:00Z'),
        endDate: new Date('2026-11-03T22:59:00Z'),
      })
      // Under way: Sunday 15 to Tuesday 17 November, its last days still ahead.
      const underWay = await event('En cours', 'manual', {
        startDate: new Date('2026-11-14T23:00:00Z'),
        endDate: new Date('2026-11-17T22:59:00Z'),
      })
      const counted = await event('Compté', 'manual', {})
      await db.attendance.create({ data: { eventId: counted.id, congregationId, inPerson: 40 } })

      await reanchorEmptyMeetings(db, {
        congregationId,
        previousTimeZone: 'Europe/Paris',
        timeZone: 'Indian/Reunion',
        now: NOW,
      })

      const read = async (id: number) =>
        db.event.findFirstOrThrow({ where: { id }, select: { startDate: true, endDate: true, allDay: true } })
      expect(await read(empty.id)).toEqual({ ...REUNION_DAYS, allDay: true })
      expect(await read(prepared.id)).toEqual({ ...REUNION_DAYS, allDay: true })
      expect(await read(handMade.id)).toEqual({
        startDate: REUNION_DAYS.startDate,
        endDate: new Date('2026-12-10T19:59:00Z'),
        allDay: true,
      })
      expect(await read(underWay.id)).toEqual({
        startDate: new Date('2026-11-14T20:00:00Z'),
        endDate: new Date('2026-11-17T19:59:00Z'),
        allDay: true,
      })
      expect(await read(past.id)).toMatchObject({ startDate: new Date('2026-11-01T23:00:00Z') })
      expect(await read(counted.id)).toMatchObject({ startDate: PARIS_DAYS.startDate })
    })
  })
})

describe('reanchorEmptyMeetings, for events of a repetition', () => {
  // A kind's repetitions hold their own hours (plan 7d-2d); a kind holds none of its own (D5), so the event keeps its
  // repetition's.
  it('keeps an untouched event at its repetition’s hours in the new zone', async () => {
    await inCongregation(async ({ db, congregationId }) => {
      const kind = await db.eventTemplate.create({
        data: { name: 'Prédication', key: 'preaching', congregationId },
      })
      const rule = await db.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-01',
          congregationId,
        },
      })
      // Wednesday 9 December, 9:30 to 11:00 in Paris.
      const meeting = await db.event.create({
        data: {
          name: 'Prédication',
          templateId: kind.id,
          origin: 'job',
          recurrenceRuleId: rule.id,
          occurrenceDay: '2026-12-09',
          startDate: new Date('2026-12-09T08:30:00Z'),
          endDate: new Date('2026-12-09T10:00:00Z'),
          congregationId,
        },
      })

      await reanchorEmptyMeetings(db, {
        congregationId,
        previousTimeZone: 'Europe/Paris',
        timeZone: 'Indian/Reunion',
        now: NOW,
      })

      // 9:30 to 11:00 in Réunion (UTC+4).
      expect(
        await db.event.findFirstOrThrow({ where: { id: meeting.id }, select: { startDate: true, endDate: true } }),
      ).toEqual({ startDate: new Date('2026-12-09T05:30:00Z'), endDate: new Date('2026-12-09T07:00:00Z') })
    })
  })
})
