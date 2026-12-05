import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { dayOf } from '~/shared/utils/calendar-day'
import { combineLocalDateTime } from '~/shared/utils/event-time'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))

// A kind may hold several repetitions in force (spec D16, D56): the job plans each from its own weekday, hours, name
// and mark (plan 7d-2a). Under the runtime role, each case in a congregation of its own, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { createProgrammeOnDay } = await import('./programme-creation.server')
const { extendRecurringEvents, syncRecurringKinds } = await import('./recurring-events.server')

const PARIS = 'Europe/Paris'
// Monday 16 November 2026, 02:00 in Paris: the job plans up to Saturday 16 January 2027.
const NOW = new Date('2026-11-16T01:00:00Z')
const HORIZON = '2027-01-16'

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
let kindSeq = 0
/** Runs `fn` in a fresh congregation in Paris, rolled back; returns what it returns. */
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `job-rules-${process.pid}-${Date.now()}-${seq++}`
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

interface RuleData {
  weekDay: number
  startTime: string
  endTime: string
  name?: string
  generatedUntil?: string
}

/** A kind with the given repetitions, all in force since 1 November. */
async function kindWithRules(tx: Tx, congregationId: number, kind: { weekDay: number | null }, rules: RuleData[]) {
  const created = await tx.eventTemplate.create({
    data: {
      name: 'Réunion pour la prédication',
      key: `preaching-${kindSeq++}`,
      weekDay: kind.weekDay,
      startTime: rules[0]?.startTime ?? '09:30',
      endTime: rules[0]?.endTime ?? '11:00',
      congregationId,
    },
  })
  const ids: number[] = []
  for (const rule of rules) {
    ids.push(
      (
        await tx.recurrenceRule.create({
          data: { ...rule, validFrom: '2026-11-01', eventKindId: created.id, congregationId },
        })
      ).id,
    )
  }
  return { kindId: created.id, ruleIds: ids }
}

const run = (tx: Tx, congregationId: number) => extendRecurringEvents(tx, { congregationId, timeZone: PARIS, now: NOW })

/** The kind's events as a person reads them: local day, hours, name, and the repetition each stands for. */
async function eventsOf(tx: Tx, kindId: number) {
  const rows = await tx.event.findMany({
    where: { templateId: kindId },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: { name: true, startDate: true, recurrenceRuleId: true, occurrenceDay: true },
  })
  return rows.map(row => ({
    day: dayOf(row.startDate, PARIS),
    time: row.startDate.toLocaleTimeString('fr-FR', { timeZone: PARIS, hour: '2-digit', minute: '2-digit' }),
    name: row.name,
    rule: row.recurrenceRuleId,
    occurrenceDay: row.occurrenceDay,
  }))
}

// « Créer un nouvel évènement » ties its event to no repetition (D75): the job tells, when it reaches the day.
describe('an event created by hand, then the job', () => {
  it('is the repetition’s occurrence at its exact hours, and an event of its own at others', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 4 }, [
        { weekDay: 4, startTime: '19:00', endTime: '20:45', generatedUntil: '2026-11-15' },
      ])
      await tx.eventTemplate.update({ where: { id: kindId }, data: { generatedUntil: '2026-11-15' } })
      const account = await tx.userAccount.create({
        data: { email: `creator-${congregationId}@test.com`, password: 'x', congregationId },
      })
      const ctx = { congregationId, timezone: PARIS, actorId: account.id }
      await createProgrammeOnDay(tx, { templateId: kindId, day: '2026-11-26' }, ctx)
      await createProgrammeOnDay(
        tx,
        { templateId: kindId, day: '2026-12-03', startTime: '14:00', endTime: '15:00' },
        ctx,
      )
      const marks = async () => ({
        kind: (await tx.eventTemplate.findFirstOrThrow({ where: { id: kindId } })).generatedUntil,
        rule: (await tx.recurrenceRule.findFirstOrThrow({ where: { id: ruleIds[0] } })).generatedUntil,
      })
      const before = await marks()
      const created = await run(tx, congregationId)
      return { before, after: await marks(), created, events: await eventsOf(tx, kindId), ruleId: ruleIds[0] }
    })
    // Creating by hand says nothing of the weeks before it.
    expect(outcome.before).toEqual({ kind: '2026-11-15', rule: '2026-11-15' })
    // The repetition's mark reaches the horizon; the kind's is written by nothing (8a-3b).
    expect(outcome.after).toEqual({ kind: '2026-11-15', rule: HORIZON })
    const on = (day: string) => outcome.events.filter(event => event.day === day).map(event => [event.time, event.rule])
    expect(on('2026-11-26')).toEqual([['19:00', outcome.ruleId]])
    expect(on('2026-12-03')).toEqual([
      ['14:00', null],
      ['19:00', outcome.ruleId],
    ])
    // Every Thursday from 19 November to 14 January but the one already made.
    expect(outcome.created).toBe(8)
  })
})

describe('the recurring-events job, for a kind holding several repetitions', () => {
  it('plans each on its own weekday, at its own hours, under its own name, with its own mark', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 1 }, [
        { weekDay: 1, startTime: '17:45', endTime: '18:45' },
        { weekDay: 3, startTime: '09:30', endTime: '11:00', name: 'Salle du Royaume' },
      ])
      // A mark an older job left on the kind: it stays as it is.
      await tx.eventTemplate.update({ where: { id: kindId }, data: { generatedUntil: '2026-10-31' } })
      const created = await run(tx, congregationId)
      const rules = await tx.recurrenceRule.findMany({ orderBy: { id: 'asc' }, select: { generatedUntil: true } })
      const kind = await tx.eventTemplate.findFirstOrThrow({ where: { id: kindId }, select: { generatedUntil: true } })
      const journal = await tx.auditLog.findMany({
        where: { action: 'event.recurring_created' },
        select: { entityId: true, metadata: true },
      })
      return { created, ruleIds, kindId, events: await eventsOf(tx, kindId), rules, kind, journal }
    })
    const [monday, wednesday] = outcome.ruleIds
    const mondays = outcome.events.filter(event => event.rule === monday)
    const wednesdays = outcome.events.filter(event => event.rule === wednesday)

    // Monday 16 November to Monday 11 January, Wednesday 18 November to Wednesday 13 January.
    expect(mondays.map(event => event.day)).toEqual([
      '2026-11-16',
      '2026-11-23',
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
      '2027-01-04',
      '2027-01-11',
    ])
    expect(new Set(mondays.map(event => `${event.time} ${event.name}`))).toEqual(
      new Set(['17:45 Réunion pour la prédication']),
    )
    expect(wednesdays).toHaveLength(9)
    expect(new Set(wednesdays.map(event => `${event.time} ${event.name}`))).toEqual(new Set(['09:30 Salle du Royaume']))
    expect(outcome.events.every(event => event.occurrenceDay === event.day)).toBe(true)
    expect(outcome.created).toBe(18)
    expect(outcome.rules).toEqual([{ generatedUntil: HORIZON }, { generatedUntil: HORIZON }])
    // Each repetition carries its own mark; the kind's is no longer written (8a-3b).
    expect(outcome.kind.generatedUntil).toBe('2026-10-31')
    // « N réunions créées »: one entry for the kind, however many repetitions made them.
    expect(outcome.journal.map(entry => ({ ...entry, metadata: JSON.parse(String(entry.metadata)) }))).toEqual([
      { entityId: outcome.kindId, metadata: { count: 18 } },
    ])
  })

  it('makes two events on a weekday two repetitions share, each at its hours', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 0 }, [
        { weekDay: 0, startTime: '09:00', endTime: '09:30', name: 'NORD' },
        { weekDay: 0, startTime: '10:30', endTime: '11:00', name: 'SUD' },
      ])
      await run(tx, congregationId)
      return { ruleIds, events: await eventsOf(tx, kindId) }
    })
    const sundays = outcome.events.filter(event => event.day === '2026-11-22')
    expect(sundays.map(event => `${event.time} ${event.name}`)).toEqual(['09:00 NORD', '10:30 SUD'])
    expect(outcome.events.filter(event => event.name === 'NORD')).toHaveLength(8)
    expect(outcome.events.filter(event => event.name === 'SUD')).toHaveLength(8)
  })

  it('links an event on a shared weekday only at a repetition’s exact hours; one at other hours takes no day', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      // Marked up to yesterday, as the backfill leaves them: planned from today.
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 0 }, [
        { weekDay: 0, startTime: '09:00', endTime: '09:30', name: 'NORD', generatedUntil: '2026-11-15' },
        { weekDay: 0, startTime: '10:30', endTime: '11:00', name: 'SUD', generatedUntil: '2026-11-15' },
      ])
      const event = (name: string, day: string, start: string, end: string) =>
        tx.event.create({
          data: {
            name,
            templateId: kindId,
            origin: 'job',
            startDate: combineLocalDateTime(day, start, PARIS),
            endDate: combineLocalDateTime(day, end, PARIS),
            congregationId,
          },
        })
      // Sunday 22 at 14:00: neither repetition's hours. Sunday 29 at SUD's hours, unlinked.
      await event('À part', '2026-11-22', '14:00', '15:00')
      await event('Ancienne', '2026-11-29', '10:30', '11:00')
      await run(tx, congregationId)
      return { ruleIds, events: await eventsOf(tx, kindId) }
    })
    const [, sud] = outcome.ruleIds
    expect(outcome.events.filter(event => event.day === '2026-11-22').map(event => [event.time, event.rule])).toEqual([
      ['09:00', outcome.ruleIds[0]],
      ['10:30', sud],
      ['14:00', null],
    ])
    // Sunday 29: the unlinked event at SUD's hours is SUD's occurrence; no second SUD that day.
    expect(outcome.events.filter(event => event.day === '2026-11-29').map(event => [event.name, event.rule])).toEqual([
      ['NORD', outcome.ruleIds[0]],
      ['Ancienne', sud],
    ])
  })

  it('never makes a second event for a meeting moved off its occurrence day', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 3 }, [
        { weekDay: 3, startTime: '19:00', endTime: '20:45', generatedUntil: '2026-11-24' },
        { weekDay: 5, startTime: '18:00', endTime: '19:00', generatedUntil: '2026-11-24' },
      ])
      // Linked to Tuesday 24's occurrence, moved to Wednesday 25 when the repetition's day changed.
      await tx.event.create({
        data: {
          name: 'Déplacée',
          templateId: kindId,
          origin: 'job',
          recurrenceRuleId: ruleIds[0],
          occurrenceDay: '2026-11-24',
          startDate: combineLocalDateTime('2026-11-25', '19:00', PARIS),
          endDate: combineLocalDateTime('2026-11-25', '20:45', PARIS),
          congregationId,
        },
      })
      await run(tx, congregationId)
      return { ruleIds, events: await eventsOf(tx, kindId) }
    })
    expect(outcome.events.filter(event => event.day === '2026-11-25').map(event => event.name)).toEqual(['Déplacée'])
    expect(outcome.events.filter(event => event.rule === outcome.ruleIds[1]).length).toBeGreaterThan(0)
  })

  it('skips a repetition whose hours cannot be read, plans the kind’s others, and leaves every other kind its meetings', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 3 }, [
        { weekDay: 3, startTime: '09:30', endTime: '11:00' },
        { weekDay: 1, startTime: '7h45', endTime: '18:45' },
      ])
      // An unlinked event of the kind on the unreadable repetition's weekday: its hours are looked at to link it.
      await tx.event.create({
        data: {
          name: 'Ancienne',
          templateId: kindId,
          origin: 'manual',
          startDate: combineLocalDateTime('2026-11-23', '12:00', PARIS),
          endDate: combineLocalDateTime('2026-11-23', '13:00', PARIS),
          congregationId,
        },
      })
      const other = await kindWithRules(tx, congregationId, { weekDay: 5 }, [
        { weekDay: 5, startTime: '18:00', endTime: '19:00' },
      ])
      await run(tx, congregationId)
      const kind = await tx.eventTemplate.findFirstOrThrow({ where: { id: kindId }, select: { generatedUntil: true } })
      return {
        ruleIds,
        kindId,
        otherId: other.kindId,
        events: await eventsOf(tx, kindId),
        others: await eventsOf(tx, other.kindId),
        kind,
      }
    })
    expect(outcome.events.filter(event => event.rule === outcome.ruleIds[0])).toHaveLength(9)
    expect(outcome.events.filter(event => event.rule === outcome.ruleIds[1])).toEqual([])
    expect(outcome.others).toHaveLength(9)
    // The kind's mark is no longer written (8a-3b).
    expect(outcome.kind.generatedUntil).toBeNull()
  })

  // A restore links the events of every recurring kind, unreadable repetitions included: it must not fail on one.
  it('links what it can when a restore meets an unreadable repetition', async () => {
    const linked = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 3 }, [
        { weekDay: 3, startTime: '09:30', endTime: '11:00' },
        { weekDay: 1, startTime: '7h45', endTime: '18:45' },
      ])
      for (const [day, start, end] of [
        ['2026-11-23', '12:00', '13:00'],
        ['2026-11-25', '09:30', '11:00'],
      ] as const) {
        await tx.event.create({
          data: {
            name: 'Restaurée',
            templateId: kindId,
            origin: 'manual',
            startDate: combineLocalDateTime(day, start, PARIS),
            endDate: combineLocalDateTime(day, end, PARIS),
            congregationId,
          },
        })
      }
      await syncRecurringKinds(tx, { congregationId, timeZone: PARIS, now: NOW })
      const rows = await eventsOf(tx, kindId)
      return { ruleIds, rows }
    })
    expect(linked.rows.map(row => [row.day, row.rule])).toEqual([
      ['2026-11-23', null],
      ['2026-11-25', linked.ruleIds[0]],
    ])
  })

  it('plans every repetition of a kind with no weekday of its own', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: null }, [
        { weekDay: 1, startTime: '17:45', endTime: '18:45' },
        { weekDay: 3, startTime: '09:30', endTime: '11:00' },
      ])
      await run(tx, congregationId)
      const rules = await tx.recurrenceRule.findMany({ orderBy: { id: 'asc' }, select: { validUntil: true } })
      return { ruleIds, events: await eventsOf(tx, kindId), rules }
    })
    expect(outcome.events.filter(event => event.rule === outcome.ruleIds[0])).toHaveLength(9)
    expect(outcome.events.filter(event => event.rule === outcome.ruleIds[1])).toHaveLength(9)
    expect(outcome.rules).toEqual([{ validUntil: null }, { validUntil: null }])
  })

  // A repetition taking over from an ended one is not the kind's only one: it never borrows the kind's mark, which would
  // take its first weeks for left out on purpose.
  it('plans a repetition that replaced an ended one from its own mark, not its kind’s', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: null }, [
        { weekDay: 1, startTime: '17:45', endTime: '18:45' },
      ])
      // The first ran far ahead and ended; the kind still carries its mark.
      await tx.recurrenceRule.update({
        where: { id: ruleIds[0] },
        data: { validUntil: '2026-11-08', generatedUntil: '2027-03-01' },
      })
      await tx.eventTemplate.update({ where: { id: kindId }, data: { generatedUntil: '2027-03-01' } })
      await tx.recurrenceRule.create({
        data: {
          eventKindId: kindId,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-11-09',
          congregationId,
        },
      })
      await run(tx, congregationId)
      return eventsOf(tx, kindId)
    })
    // Every Wednesday from 18 November to the horizon.
    expect(outcome).toHaveLength(9)
  })

  // Réglages' weekday no longer reaches a kind's repetitions (plan 7d-2d): one that loses it keeps planning them.
  it('keeps planning the repetition of a kind that lost its weekday in Réglages', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId } = await kindWithRules(tx, congregationId, { weekDay: null }, [
        { weekDay: 1, startTime: '17:45', endTime: '18:45' },
      ])
      await run(tx, congregationId)
      const rules = await tx.recurrenceRule.findMany({ where: { eventKindId: kindId }, select: { validUntil: true } })
      return { events: await eventsOf(tx, kindId), rules }
    })
    expect(outcome.events).toHaveLength(9)
    expect(outcome.rules).toEqual([{ validUntil: null }])
  })

  // Once a kind holds a repetition, its own hours are read no more: a « 7pm » left on it stops nothing.
  it('plans the one repetition of a kind whose own hours cannot be read, never copying them onto it', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId } = await kindWithRules(tx, congregationId, { weekDay: 1 }, [
        { weekDay: 1, startTime: '17:45', endTime: '18:45' },
      ])
      await tx.eventTemplate.update({ where: { id: kindId }, data: { startTime: '7pm' } })
      const other = await kindWithRules(tx, congregationId, { weekDay: 5 }, [
        { weekDay: 5, startTime: '18:00', endTime: '19:00' },
      ])
      await run(tx, congregationId)
      const rules = await tx.recurrenceRule.findMany({
        where: { eventKindId: kindId },
        select: { startTime: true, endTime: true, validUntil: true },
      })
      return { rules, events: await eventsOf(tx, kindId), others: await eventsOf(tx, other.kindId) }
    })
    // Never the kind's « 7pm » copied onto it.
    expect(outcome.rules).toEqual([{ startTime: '17:45', endTime: '18:45', validUntil: null }])
    expect(outcome.events).toHaveLength(9)
    expect(outcome.others).toHaveLength(9)
  })

  // With several, the kind's own weekday and hours are copied onto none: what they say stops nothing.
  it('plans several readable repetitions of a kind whose own hours cannot be read', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 1 }, [
        { weekDay: 1, startTime: '17:45', endTime: '18:45' },
        { weekDay: 3, startTime: '09:30', endTime: '11:00' },
      ])
      await tx.eventTemplate.update({ where: { id: kindId }, data: { startTime: '7h45' } })
      await run(tx, congregationId)
      return { ruleIds, events: await eventsOf(tx, kindId) }
    })
    for (const id of outcome.ruleIds) expect(outcome.events.filter(event => event.rule === id)).toHaveLength(9)
  })

  it('plans each repetition from its own mark, and leaves the days another one already made', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const { kindId, ruleIds } = await kindWithRules(tx, congregationId, { weekDay: 1 }, [
        { weekDay: 1, startTime: '17:45', endTime: '18:45', generatedUntil: HORIZON },
        { weekDay: 3, startTime: '09:30', endTime: '11:00', generatedUntil: '2026-11-30' },
      ])
      await tx.eventTemplate.update({ where: { id: kindId }, data: { generatedUntil: HORIZON } })
      await run(tx, congregationId)
      return { ruleIds, events: await eventsOf(tx, kindId) }
    })
    expect(outcome.events.filter(event => event.rule === outcome.ruleIds[0])).toEqual([])
    const wednesdays = outcome.events.filter(event => event.rule === outcome.ruleIds[1])
    expect(wednesdays[0]?.day).toBe('2026-12-02')
    expect(wednesdays.at(-1)?.day).toBe('2027-01-13')
  })
})
