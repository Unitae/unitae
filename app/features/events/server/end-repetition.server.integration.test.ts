import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { dayOf } from '~/shared/utils/calendar-day'
import {
  inCongregation as inOwnCongregation,
  NOW,
  PARIS,
  type Stoppable,
  stoppable,
  stoppableDb,
  type Tx,
} from '~/tests/fixtures/stoppable-repetition'

const audited = vi.hoisted(() => [] as { action: string; entityId: number; metadata?: unknown }[])
vi.mock('~/shared/domain/audit.server', async importOriginal => {
  const record = (entry: { action: string; entityId: number; metadata?: unknown }) => audited.push(entry)
  return {
    ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
    audit: record,
    auditInTransaction: async (_tx: unknown, entry: { action: string; entityId: number; metadata?: unknown }) =>
      record(entry),
  }
})

// « Arrêter… » and « Changer la fin… » (spec D32, D67, D78; plan 7d-3b-1): what a new last day takes away and keeps. Who
// is told is cancelled-notices.server.integration.test.ts. Under the runtime role, rolled back.

const testDb = stoppableDb()
const { changeRepetition } = await import('./change-repetition.server')
const { endRepetition } = await import('./end-repetition.server')
const { createRepetition } = await import('./repetition-writes.server')
const { extendRecurringEvents } = await import('./recurring-events.server')

// Two months and a half later, every week of the horizon gone by.
const LATER = new Date('2027-02-15T09:00:00Z')

beforeEach(() => {
  audited.length = 0
})
afterAll(async () => {
  await testDb.$disconnect()
})

const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)
const fixture = stoppable
type Fixture = Stoppable

const end = (tx: Tx, f: Fixture, lastDay: string | null, rule = f.rule, now = NOW) =>
  endRepetition(tx, rule, lastDay, { congregationId: f.congregationId, actorId: f.actorId, timeZone: PARIS, now })

const job = (tx: Tx, f: Fixture, now: Date) =>
  extendRecurringEvents(tx, { congregationId: f.congregationId, timeZone: PARIS, now })

const daysOf = async (tx: Tx, f: Fixture) =>
  (
    await tx.event.findMany({
      where: { templateId: f.kind },
      orderBy: [{ startDate: 'asc' }],
      select: { startDate: true },
    })
  ).map(row => dayOf(row.startDate, PARIS))

const rulesOf = (tx: Tx, f: Fixture) =>
  tx.recurrenceRule.findMany({
    where: { eventKindId: f.kind },
    orderBy: { id: 'asc' },
    select: { id: true, validFrom: true, validUntil: true },
  })

describe('endRepetition, on a last day', () => {
  it('deletes what comes after it, prepared or not, and keeps what is changed on its own, counted or begun', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const before = await f.event('2026-12-02')
      const untouched = await f.event('2026-12-09')
      const prepared = await f.event('2026-12-16')
      await tx.item.update({ where: { id: prepared.item }, data: { name: 'Conducteur et lecteur' } })
      const own = await f.event('2026-12-23', { hour: '10:00' })
      await tx.event.update({ where: { id: own.id }, data: { changedOnce: true } })
      const counted = await f.event('2026-12-30')
      await tx.attendance.create({ data: { eventId: counted.id, inPerson: 10, congregationId } })
      const result = await end(tx, f, '2026-12-08')
      const left = await tx.event.findMany({
        where: { templateId: f.kind },
        orderBy: { id: 'asc' },
        select: { id: true, recurrenceRuleId: true, occurrenceDay: true, changedOnce: true },
      })
      const schedules = await tx.schedule.findMany({ orderBy: { id: 'asc' }, select: { id: true } })
      return {
        f,
        result,
        left,
        schedules,
        rules: await rulesOf(tx, f),
        ids: { before, untouched, prepared, own, counted },
      }
    })
    expect(o.result).toEqual({ id: o.f.rule, done: 'ended', deleted: 2 })
    expect(o.rules).toEqual([{ id: o.f.rule, validFrom: '2026-11-04', validUntil: '2026-12-08' }])
    expect(o.left).toEqual([
      { id: o.ids.before.id, recurrenceRuleId: o.f.rule, occurrenceDay: '2026-12-02', changedOnce: false },
      { id: o.ids.own.id, recurrenceRuleId: o.f.rule, occurrenceDay: '2026-12-23', changedOnce: true },
      { id: o.ids.counted.id, recurrenceRuleId: o.f.rule, occurrenceDay: '2026-12-30', changedOnce: false },
    ])
    // The counted one keeps its schedule, as the two others that stay do.
    expect(o.schedules.map(row => row.id)).toEqual([o.ids.before.schedule, o.ids.own.schedule, o.ids.counted.schedule])
  })

  it('keeps one already begun on the day it stops', async () => {
    const days = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      // Standing for Wednesday, under way on Monday 30 November.
      const begun = await f.event('2026-12-02')
      await tx.event.update({ where: { id: begun.id }, data: { startDate: new Date('2026-11-30T08:30:00Z') } })
      await f.event('2026-12-09')
      await end(tx, f, '2026-11-30')
      return daysOf(tx, f)
    })
    expect(days).toEqual(['2026-11-30'])
  })

  it('is never made again by the job, its kind still holding a weekday', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-02')
      await f.event('2026-12-09')
      await end(tx, f, '2026-12-08')
      const made = [await job(tx, f, NOW), await job(tx, f, LATER)]
      return { made, days: await daysOf(tx, f), rules: await rulesOf(tx, f) }
    })
    expect(o.made).toEqual([0, 0])
    expect(o.days).toEqual(['2026-12-02'])
    expect(o.rules).toHaveLength(1)
  })

  it('ends with its change to come, whose events go, one changed on its own staying as an event of its own', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      await changeRepetition(
        tx,
        f.rule,
        {
          weekDay: 4,
          startTime: '10:00',
          endTime: '11:30',
          name: null,
          fieldValues: {},
          assignees: { [f.conductor]: f.alain.member },
          from: '2027-01-04',
          movePrepared: false,
        },
        { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW },
      )
      const [, next] = await rulesOf(tx, f)
      await f.event('2027-01-07', { rule: next?.id })
      const own = await f.event('2027-01-14', { rule: next?.id })
      await tx.event.update({ where: { id: own.id }, data: { changedOnce: true } })
      const result = await end(tx, f, '2026-12-31')
      const kept = await tx.event.findUnique({
        where: { id: own.id },
        select: { recurrenceRuleId: true, occurrenceDay: true, changedOnce: true },
      })
      return { f, result, kept, days: await daysOf(tx, f), rules: await rulesOf(tx, f), later: await job(tx, f, LATER) }
    })
    expect(o.result).toEqual({ id: o.f.rule, done: 'ended', deleted: 1 })
    expect(o.rules).toEqual([{ id: o.f.rule, validFrom: '2026-11-04', validUntil: '2026-12-31' }])
    expect(o.days).toEqual(['2026-12-09', '2027-01-14'])
    expect(o.kept).toEqual({ recurrenceRuleId: null, occurrenceDay: null, changedOnce: true })
    expect(o.later).toBe(0)
  })

  it('ends only the change to come when its last day comes after it', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-31' })
      const next = await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 3,
          startTime: '10:00',
          endTime: '11:30',
          validFrom: '2027-01-01',
          generatedUntil: '2027-01-30',
          congregationId,
        },
      })
      await f.event('2026-12-30')
      await f.event('2027-01-06', { rule: next.id })
      await f.event('2027-01-20', { rule: next.id })
      await end(tx, f, '2027-01-10')
      return { days: await daysOf(tx, f), rules: (await rulesOf(tx, f)).map(rule => rule.validUntil) }
    })
    expect(o.days).toEqual(['2026-12-30', '2027-01-06'])
    expect(o.rules).toEqual(['2026-12-31', '2027-01-10'])
  })

  it('deletes one that has not started, and the job does not bring it back', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2027-01-06', generatedUntil: null })
      await f.event('2027-01-06')
      const result = await end(tx, f, '2026-11-30')
      const kind = await tx.eventTemplate.findFirstOrThrow({
        where: { id: f.kind },
        select: { weekDay: true, generatedUntil: true },
      })
      const made = [await job(tx, f, NOW), await job(tx, f, LATER)]
      return { f, result, kind, made, rules: await rulesOf(tx, f), days: await daysOf(tx, f) }
    })
    expect(o.result).toEqual({ id: null, done: 'removed', deleted: 1 })
    // Kept for the job before 8a-3a (T9), which would give a kind still holding a weekday a repetition back.
    expect(o.kind).toEqual({ weekDay: null, generatedUntil: '2026-11-29' })
    expect(o.made).toEqual([0, 0])
    expect(o.rules).toEqual([])
    expect(o.days).toEqual([])
  })

  it('deletes one none of whose days came', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-11-30', generatedUntil: null })
      return { result: await end(tx, f, '2026-12-01'), rules: await rulesOf(tx, f), later: await job(tx, f, LATER) }
    })
    expect(o).toEqual({ result: { id: null, done: 'removed', deleted: 0 }, rules: [], later: 0 })
  })

  // The kind's mark says what was made for the one that is gone: the one left, or the next, would take those weeks for
  // left out on purpose.
  it('leaves no mark behind for the next repetition of its kind, nor for the one left', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const days: string[][] = []
      for (const before of [false, true]) {
        const f = await fixture(tx, congregationId, { validFrom: '2027-01-06', generatedUntil: null })
        const next = () =>
          tx.recurrenceRule.create({
            data: {
              eventKindId: f.kind,
              weekDay: 2,
              startTime: '18:00',
              endTime: '19:00',
              validFrom: '2026-12-08',
              congregationId,
            },
          })
        if (before) await next()
        await end(tx, f, '2026-11-30')
        if (!before) await next()
        await job(tx, f, NOW)
        days.push((await daysOf(tx, f)).slice(0, 2))
      }
      return days
    })
    expect(o).toEqual([
      ['2026-12-08', '2026-12-15'],
      ['2026-12-08', '2026-12-15'],
    ])
  })

  // It stays as an event of its own kind, unlinked: with no mark, the next repetition would start after it.
  it('starts the next repetition of its kind today, whatever event of it stayed ahead', async () => {
    const days = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2027-01-06', generatedUntil: null })
      const own = await f.event('2027-01-13')
      await tx.event.update({ where: { id: own.id }, data: { changedOnce: true } })
      await end(tx, f, '2026-11-30')
      // The next one, as « Nouvelle récurrence » creates it: its own mark says nothing of it is made yet (8a-3a).
      await createRepetition(
        tx,
        f.kind,
        {
          weekDay: 2,
          startTime: '18:00',
          endTime: '19:00',
          validFrom: '2026-12-08',
          validUntil: null,
          name: null,
          fieldValues: {},
          assignees: {},
        },
        { congregationId, actorId: f.actorId },
      )
      await job(tx, f, NOW)
      return (await daysOf(tx, f)).slice(0, 3)
    })
    expect(days).toEqual(['2026-12-08', '2026-12-15', '2026-12-22'])
  })

  // Its kind's mark, put back to yesterday, is before its first day: nothing of it is made, and no week is done.
  it('leaves no week out of the next one changed before the job ran', async () => {
    // A Thursday: yesterday is in the middle of its week.
    const thursday = new Date('2026-12-03T09:00:00Z')
    const days = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2027-01-06', generatedUntil: null })
      await end(tx, f, '2026-12-03', f.rule, thursday)
      const next = await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 2,
          startTime: '18:00',
          endTime: '19:00',
          validFrom: '2026-12-03',
          assignees: {},
          congregationId,
        },
      })
      await changeRepetition(
        tx,
        next.id,
        {
          weekDay: 6,
          startTime: '18:00',
          endTime: '19:00',
          name: null,
          fieldValues: {},
          assignees: {},
          from: '2026-12-03',
          movePrepared: false,
        },
        { congregationId, actorId: f.actorId, timeZone: PARIS, now: thursday },
      )
      await job(tx, f, thursday)
      return (await daysOf(tx, f)).slice(0, 2)
    })
    expect(days).toEqual(['2026-12-05', '2026-12-12'])
  })

  it('brings the weeks of a lengthened one back though another of its kind goes the same day', async () => {
    const days = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-08' })
      const other = await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 5,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2027-01-06',
          congregationId,
        },
      })
      await end(tx, f, null)
      await end(tx, f, '2026-11-30', other.id)
      await job(tx, f, NOW)
      return (await daysOf(tx, f)).slice(0, 2)
    })
    expect(days).toEqual(['2026-12-09', '2026-12-16'])
  })

  it('leaves the kind’s other repetitions alone', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const friday = await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 5,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-04',
          generatedUntil: '2027-01-30',
          congregationId,
        },
      })
      await f.event('2026-12-11', { rule: friday.id })
      await f.event('2026-12-09')
      await end(tx, f, '2026-12-01')
      return { days: await daysOf(tx, f), rules: (await rulesOf(tx, f)).map(rule => rule.validUntil) }
    })
    expect(o.days).toEqual(['2026-12-11'])
    expect(o.rules).toEqual(['2026-12-01', null])
  })

  it('refuses a day gone by, one that has ended, and another congregation’s', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const past = await end(tx, f, '2026-11-29')
      const today = await end(tx, f, '2026-11-30')
      await tx.recurrenceRule.update({ where: { id: f.rule }, data: { validUntil: '2026-11-25' } })
      const ended = await end(tx, f, null)
      const other = await endRepetition(tx, f.rule, '2026-12-08', {
        congregationId: congregationId + 1_000_000,
        actorId: f.actorId,
        timeZone: PARIS,
        now: NOW,
      })
      return { past, today, ended, other }
    })
    expect(o.past).toEqual({ refused: 'past' })
    expect(o.today).toMatchObject({ done: 'ended' })
    expect(o.ended).toEqual({ refused: 'ended' })
    expect(o.other).toBeNull()
  })

  it('writes nothing for the end it has', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-31' })
      await f.event('2026-12-30')
      return { f, result: await end(tx, f, '2026-12-31'), days: await daysOf(tx, f) }
    })
    expect(o.result).toEqual({ id: o.f.rule, done: 'same', deleted: 0 })
    expect(o.days).toEqual(['2026-12-30'])
    expect(audited).toEqual([])
  })

  it('records what it ended, and each event it deleted', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const gone = await f.event('2026-12-09')
      await end(tx, f, '2026-12-08')
      return { f, gone }
    })
    expect(audited.map(entry => [entry.action, entry.entityId, entry.metadata])).toEqual([
      ['event.deleted', o.gone.id, undefined],
      ['recurrence_rule.ended', o.f.rule, { lastDay: '2026-12-08', deleted: 1 }],
    ])
  })
})

describe('endRepetition, on a later day or none', () => {
  it('brings the weeks after its former end back, the kind’s only repetition and its mark', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      for (const day of ['2026-12-02', '2026-12-09', '2026-12-16']) await f.event(day)
      await end(tx, f, '2026-12-08')
      // The job has passed the weeks after its end meanwhile.
      await job(tx, f, NOW)
      const result = await end(tx, f, null)
      const marks = {
        kind: (await tx.eventTemplate.findFirstOrThrow({ where: { id: f.kind } })).generatedUntil,
        rule: (await tx.recurrenceRule.findFirstOrThrow({ where: { id: f.rule } })).generatedUntil,
      }
      await job(tx, f, NOW)
      return {
        f,
        result,
        marks,
        days: await daysOf(tx, f),
        rules: (await rulesOf(tx, f)).map(rule => rule.validUntil),
      }
    })
    expect(o.result).toEqual({ id: o.f.rule, done: 'lengthened', deleted: 0 })
    // Both marks put back to its former end, the kind's kept in step for the job before 8a-3a (T9).
    expect(o.marks).toEqual({ kind: '2026-12-08', rule: '2026-12-08' })
    expect(o.rules).toEqual([null])
    expect(o.days).toEqual([
      '2026-12-02',
      '2026-12-09',
      '2026-12-16',
      '2026-12-23',
      '2026-12-30',
      '2027-01-06',
      '2027-01-13',
      '2027-01-20',
      '2027-01-27',
    ])
  })

  it('makes no week twice where an event stayed, and stops on its new last day', async () => {
    const days = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-08' })
      // Another repetition of the kind, so each keeps its own mark.
      await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 5,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2020-01-01',
          validUntil: '2020-02-01',
          congregationId,
        },
      })
      const own = await f.event('2026-12-16')
      await tx.event.update({
        where: { id: own.id },
        data: { changedOnce: true, startDate: new Date('2026-12-17T09:00:00Z') },
      })
      await end(tx, f, '2026-12-31')
      await job(tx, f, NOW)
      await job(tx, f, LATER)
      return daysOf(tx, f)
    })
    expect(days).toEqual(['2026-12-09', '2026-12-17', '2026-12-23', '2026-12-30'])
  })

  it('records the new end', async () => {
    const f = await inCongregation(async (tx, congregationId) => {
      const made = await fixture(tx, congregationId, { validUntil: '2026-12-08' })
      await end(tx, made, '2026-12-31')
      return made
    })
    expect(audited.map(entry => [entry.action, entry.entityId, entry.metadata])).toEqual([
      ['recurrence_rule.updated', f.rule, { fields: ['validUntil'], lastDay: '2026-12-31' }],
    ])
  })
})
