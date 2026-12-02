import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// The logger names what the sync skips.
const logged = vi.hoisted(() => [] as { message: string; context: Record<string, unknown> }[])
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({
    error: (message: string, context: Record<string, unknown>) => logged.push({ message, context }),
    warn: vi.fn(),
    info: vi.fn(),
  }),
}))

// A recurring kind gets its repetition and its events their occurrences from the job (plan 7d-1, spec §7), under the
// runtime role: a kind's first events on its weekday linked, those at other hours changed on their own, the other days
// left, a kind with several repetitions linked to each, and a second run changing nothing. Each case in a congregation
// of its own, rolled back.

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

  it('links its events at its exact hours on its weekday, leaving other hours and another day alone', () => {
    expect(outcome.events).toEqual([
      { name: 'first', occurrenceDay: '2026-09-03', changedOnce: false, linked: true },
      { name: 'in step', occurrenceDay: '2026-12-03', changedOnce: false, linked: true },
      // Made at 18:30 by hand: an event of its own (user, 2026-12-02).
      { name: 'other hours', occurrenceDay: null, changedOnce: false, linked: false },
      { name: 'wednesday', occurrenceDay: null, changedOnce: false, linked: false },
    ])
  })

  it('changes nothing when run again', () => {
    expect(outcome.again).toEqual({ rules: 1, linked: 2 })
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
      // Monday 7 December 00:00 to Sunday 13 December 23:59, Paris (winter time); then one run a day longer by hand.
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
      { occurrenceDay: null, changedOnce: false },
    ])
  })

  it('lets go of the events after its last day when a kind stops recurring, for its next repetition to take', async () => {
    const result = await inCongregation(PARIS, async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({
        data: { name: 'Semaine', key: 'again', weekDay: 4, startTime: '19:00', endTime: '20:45', congregationId },
      })
      const ctx = { congregationId, timeZone: PARIS, today: TODAY }
      const event = (startDate: string, endDate: string) =>
        tx.event.create({
          data: {
            name: 'S',
            startDate: at(startDate),
            endDate: at(endDate),
            templateId: kind.id,
            origin: 'job',
            congregationId,
          },
        })
      // Thursday 19 November (past) and 10 December (ahead), at its hours.
      await event('2026-11-19T18:00:00Z', '2026-11-19T19:45:00Z')
      await event('2026-12-10T18:00:00Z', '2026-12-10T19:45:00Z')
      const sync = async (weekDay: number | null) => {
        const loaded = await tx.eventTemplate.update({ where: { id: kind.id }, data: { weekDay } })
        const { rules } = await syncKindRule(tx, loaded, ctx)
        return rules[0]
      }
      const first = await sync(4)
      await sync(null)
      const afterEnd = await tx.event.findMany({
        orderBy: { startDate: 'asc' },
        select: { recurrenceRuleId: true, occurrenceDay: true },
      })
      const second = await sync(4)
      const afterAgain = await tx.event.findMany({
        orderBy: { startDate: 'asc' },
        select: { recurrenceRuleId: true, occurrenceDay: true },
      })
      return { first: first?.id, second, afterEnd, afterAgain, rules: await tx.recurrenceRule.count() }
    })
    // Ended, it keeps its past event and lets the coming one go.
    expect(result.afterEnd).toEqual([
      { recurrenceRuleId: result.first, occurrenceDay: '2026-11-19' },
      { recurrenceRuleId: null, occurrenceDay: null },
    ])
    // Recurring again: a second repetition from today, which takes the coming event; the past one stays with the first.
    expect(result.rules).toBe(2)
    expect(result.second).toMatchObject({ validFrom: TODAY, validUntil: null })
    expect(result.afterAgain).toEqual([
      { recurrenceRuleId: result.first, occurrenceDay: '2026-11-19' },
      { recurrenceRuleId: result.second?.id, occurrenceDay: '2026-12-10' },
    ])
  })

  it('never links a second event to an occurrence already held, nor two events of one day', async () => {
    const rows = await inCongregation(PARIS, async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({
        data: { name: 'Semaine', key: 'held', weekDay: 4, startTime: '19:00', endTime: '20:45', congregationId },
      })
      const ctx = { congregationId, timeZone: PARIS, today: TODAY }
      // At the kind's hours, 19:00 to 20:45 Paris.
      const event = (name: string, startDate: string) =>
        tx.event.create({
          data: {
            name,
            startDate: at(startDate),
            endDate: new Date(at(startDate).getTime() + 105 * 60_000),
            templateId: kind.id,
            origin: 'manual',
            congregationId,
          },
        })
      await event('linked', '2026-12-03T18:00:00Z')
      const loaded = await tx.eventTemplate.findFirstOrThrow({ where: { id: kind.id } })
      await syncKindRule(tx, loaded, ctx)
      // A second event at the same hours on a Thursday already held, then two on the next one.
      await event('same day', '2026-12-03T18:00:00Z')
      await event('first of two', '2026-12-10T18:00:00Z')
      await event('second of two', '2026-12-10T18:00:00Z')
      await syncKindRule(tx, loaded, ctx)
      return tx.event.findMany({ orderBy: { id: 'asc' }, select: { name: true, occurrenceDay: true } })
    })
    expect(rows).toEqual([
      { name: 'linked', occurrenceDay: '2026-12-03' },
      { name: 'same day', occurrenceDay: null },
      { name: 'first of two', occurrenceDay: '2026-12-10' },
      { name: 'second of two', occurrenceDay: null },
    ])
  })

  // Several repetitions of a kind in force (spec D16, D56): each links its own; none is copied from the kind.
  it('links each repetition its own events, and keeps a kind holding several out of step with none', async () => {
    logged.length = 0
    const result = await inCongregation(PARIS, async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({
        data: { name: 'Semaine', key: 'several', weekDay: 4, startTime: '19:00', endTime: '20:45', congregationId },
      })
      for (const weekDay of [4, 6]) {
        await tx.recurrenceRule.create({
          data: {
            eventKindId: kind.id,
            weekDay,
            startTime: '19:00',
            endTime: '20:45',
            validFrom: '2026-09-01',
            congregationId,
          },
        })
      }
      // Thursday 3 December at 19:00 and Saturday 5 December at 19:00 Paris: one for each repetition.
      for (const [start, end] of [
        ['2026-12-03T18:00:00Z', '2026-12-03T19:45:00Z'],
        ['2026-12-05T18:00:00Z', '2026-12-05T19:45:00Z'],
      ] as const) {
        await tx.event.create({
          data: { name: 'S', startDate: at(start), endDate: at(end), templateId: kind.id, congregationId },
        })
      }
      // Réglages would set Friday on the kind: with two repetitions, neither follows it.
      const loaded = await tx.eventTemplate.update({ where: { id: kind.id }, data: { weekDay: 5 } })
      const rules = await syncKindRule(tx, loaded, { congregationId, timeZone: PARIS, today: TODAY })
      const links = await tx.event.findMany({
        orderBy: { startDate: 'asc' },
        select: { occurrenceDay: true, recurrenceRule: { select: { weekDay: true } } },
      })
      return { rules: rules.rules.map(rule => rule.weekDay), links }
    })
    expect(result.rules).toEqual([4, 6])
    expect(result.links).toEqual([
      { occurrenceDay: '2026-12-03', recurrenceRule: { weekDay: 4 } },
      { occurrenceDay: '2026-12-05', recurrenceRule: { weekDay: 6 } },
    ])
    expect(logged).toEqual([])
  })

  it('names and skips a kind whose weekday or hours cannot be read, creating no repetition', async () => {
    logged.length = 0
    const rules = await inCongregation(PARIS, async (tx, congregationId) => {
      const ctx = { congregationId, timeZone: PARIS, today: TODAY }
      for (const [key, data] of [
        ['weekday', { weekDay: 7, startTime: '19:00', endTime: '20:45' }],
        ['hours', { weekDay: 4, startTime: '7pm', endTime: '20:45' }],
      ] as const) {
        const kind = await tx.eventTemplate.create({ data: { name: key, key, ...data, congregationId } })
        await tx.event.create({
          data: {
            name: key,
            startDate: at('2026-12-03T18:00:00Z'),
            endDate: at('2026-12-03T19:45:00Z'),
            templateId: kind.id,
            congregationId,
          },
        })
        expect(await syncKindRule(tx, kind, ctx)).toEqual({ rules: [], inForce: 0 })
      }
      return tx.recurrenceRule.count()
    })
    expect(rules).toBe(0)
    expect(logged.map(entry => entry.context.reason)).toEqual(['weekday', 'hours'])
  })
})
