import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// A recurring kind gets its repetition and its events their occurrences from the job (plan 7d-1, spec §7), under the
// runtime role: a kind's first events on its weekday linked, those at other hours changed on their own, the other days
// left, and a second run changing nothing. Each case in a congregation of its own, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { syncKindRule } = await import('./recurrence-rules.server')

const PARIS = 'Europe/Paris'
const TODAY = '2026-11-30'

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
/** Runs `fn` in a fresh congregation in `timeZone`, rolled back; returns what it returns. */
async function inCongregation<T>(timeZone: string, fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `rules-${process.pid}-${Date.now()}-${seq++}`
      const congregationId = (
        await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: timeZone } })
      ).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      result = await fn(tx, congregationId)
      throw new Rollback()
    })
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

const at = (iso: string) => new Date(iso)

describe('syncKindRule', () => {
  let outcome: {
    rule: { weekDay: number; startTime: string; endTime: string; validFrom: string; generatedUntil: string | null }
    events: { name: string; occurrenceDay: string | null; changedOnce: boolean; linked: boolean }[]
    again: { rules: number; linked: number }
  }

  beforeAll(async () => {
    outcome = await inCongregation(PARIS, async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({
        data: {
          name: 'Réunion de semaine',
          key: 'midweek',
          weekDay: 4,
          startTime: '19:00',
          endTime: '20:45',
          generatedUntil: '2027-01-28',
          congregationId,
        },
      })
      const event = (name: string, startDate: string, endDate: string, origin = 'job') =>
        tx.event.create({
          data: { name, startDate: at(startDate), endDate: at(endDate), templateId: kind.id, origin, congregationId },
        })
      // Thursday 3 September at 19:00 Paris (summer time): its first event, prepared by hand.
      await event('first', '2026-09-03T17:00:00Z', '2026-09-03T18:45:00Z', 'manual')
      // Thursday 3 December at its hours, then at 18:30, then a Wednesday.
      await event('in step', '2026-12-03T18:00:00Z', '2026-12-03T19:45:00Z')
      await event('other hours', '2026-12-10T17:30:00Z', '2026-12-10T19:45:00Z')
      await event('wednesday', '2026-12-16T18:00:00Z', '2026-12-16T19:45:00Z')

      const loaded = await tx.eventTemplate.findFirstOrThrow({ where: { id: kind.id } })
      await syncKindRule(tx, loaded, { congregationId, timeZone: PARIS, today: TODAY })
      const rule = await tx.recurrenceRule.findFirstOrThrow({ where: { eventKindId: kind.id } })
      const read = async () =>
        (
          await tx.event.findMany({
            orderBy: { startDate: 'asc' },
            select: { name: true, occurrenceDay: true, changedOnce: true, recurrenceRuleId: true },
          })
        ).map(({ recurrenceRuleId, ...row }) => ({ ...row, linked: recurrenceRuleId === rule.id }))
      const events = await read()

      await syncKindRule(tx, loaded, { congregationId, timeZone: PARIS, today: TODAY })
      const again = {
        rules: await tx.recurrenceRule.count(),
        linked: (await read()).filter(row => row.linked).length,
      }
      return { rule, events, again }
    })
  })

  it('gives the recurring kind one repetition from its first event, at its day and hours, carrying its mark', () => {
    expect(outcome.rule).toMatchObject({
      weekDay: 4,
      startTime: '19:00',
      endTime: '20:45',
      validFrom: '2026-09-03',
      generatedUntil: '2027-01-28',
    })
  })

  it('links its events on its weekday to their occurrence, marks other hours, and leaves another day alone', () => {
    expect(outcome.events).toEqual([
      { name: 'first', occurrenceDay: '2026-09-03', changedOnce: false, linked: true },
      { name: 'in step', occurrenceDay: '2026-12-03', changedOnce: false, linked: true },
      { name: 'other hours', occurrenceDay: '2026-12-10', changedOnce: true, linked: true },
      { name: 'wednesday', occurrenceDay: null, changedOnce: false, linked: false },
    ])
  })

  it('changes nothing when run again', () => {
    expect(outcome.again).toEqual({ rules: 1, linked: 3 })
  })

  it('reads the local day in the congregation’s own zone', async () => {
    // 23:30 on Wednesday in UTC is Thursday morning in Tokyo, the kind's weekday there.
    const linked = await inCongregation('Asia/Tokyo', async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({
        data: { name: 'Matin', key: 'morning', weekDay: 4, startTime: '08:30', endTime: '10:00', congregationId },
      })
      await tx.event.create({
        data: {
          name: 'Matin',
          startDate: at('2026-12-02T23:30:00Z'),
          endDate: at('2026-12-03T01:00:00Z'),
          templateId: kind.id,
          origin: 'job',
          congregationId,
        },
      })
      const loaded = await tx.eventTemplate.findFirstOrThrow({ where: { id: kind.id } })
      await syncKindRule(tx, loaded, { congregationId, timeZone: 'Asia/Tokyo', today: TODAY })
      return tx.event.findFirstOrThrow({ select: { occurrenceDay: true, changedOnce: true } })
    })
    expect(linked).toEqual({ occurrenceDay: '2026-12-03', changedOnce: false })
  })

  it('follows a kind moved to another day in place, and ends its repetition when it stops recurring', async () => {
    const steps = await inCongregation(PARIS, async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({
        data: { name: 'Week-end', key: 'weekend', weekDay: 6, startTime: '10:00', endTime: '11:45', congregationId },
      })
      const ctx = { congregationId, timeZone: PARIS, today: TODAY }
      const sync = async (data: { weekDay: number | null; startTime?: string }) => {
        const loaded = await tx.eventTemplate.update({ where: { id: kind.id }, data })
        await syncKindRule(tx, loaded, ctx)
        return tx.recurrenceRule.findMany({
          select: { weekDay: true, startTime: true, validFrom: true, validUntil: true },
        })
      }
      // Backdate its start, so ending it keeps a day in force.
      await sync({ weekDay: 6 })
      await tx.recurrenceRule.updateMany({ data: { validFrom: '2026-10-03' } })
      return { moved: await sync({ weekDay: 0, startTime: '09:30' }), stopped: await sync({ weekDay: null }) }
    })
    expect(steps.moved).toEqual([{ weekDay: 0, startTime: '09:30', validFrom: '2026-10-03', validUntil: null }])
    expect(steps.stopped).toEqual([
      { weekDay: 0, startTime: '09:30', validFrom: '2026-10-03', validUntil: '2026-11-29' },
    ])
  })

  it('gives a whole-days kind its repetition by its first day and length', async () => {
    const rows = await inCongregation(PARIS, async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({
        data: {
          name: 'Semaine de nettoyage',
          key: 'cleaning',
          weekDay: 1,
          wholeDays: true,
          durationDays: 7,
          congregationId,
        },
      })
      // Monday 7 December 00:00 to Sunday 13 December 23:59, Paris (winter time); then one run a day longer.
      for (const [startDate, endDate] of [
        ['2026-12-06T23:00:00Z', '2026-12-13T22:59:00Z'],
        ['2026-12-13T23:00:00Z', '2026-12-21T22:59:00Z'],
      ] as const) {
        await tx.event.create({
          data: {
            name: 'Nettoyage',
            startDate: at(startDate),
            endDate: at(endDate),
            allDay: true,
            templateId: kind.id,
            origin: 'job',
            congregationId,
          },
        })
      }
      const loaded = await tx.eventTemplate.findFirstOrThrow({ where: { id: kind.id } })
      await syncKindRule(tx, loaded, { congregationId, timeZone: PARIS, today: TODAY })
      return tx.event.findMany({ orderBy: { startDate: 'asc' }, select: { occurrenceDay: true, changedOnce: true } })
    })
    expect(rows).toEqual([
      { occurrenceDay: '2026-12-07', changedOnce: false },
      { occurrenceDay: '2026-12-14', changedOnce: true },
    ])
  })
})
