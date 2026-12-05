import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import { repetitionComing } from './repetition-events.queries'

// What the repetition form lists (board TourB-Repetition, plan 7d-3a): its coming events, what each is to it, and the
// days deleted on purpose. Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}
const PARIS = 'Europe/Paris'

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `rep-coming-${process.pid}-${Date.now()}-${seq++}`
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

interface Marks {
  kind?: string
  rule?: string
  validUntil?: string
}

async function fixture(tx: Tx, congregationId: number, marks: Marks = {}) {
  const kind = await tx.eventTemplate.create({
    data: { name: 'Prédication', key: `c-${seq++}`, generatedUntil: marks.kind ?? null, congregationId },
  })
  const rule = await tx.recurrenceRule.create({
    data: {
      eventKindId: kind.id,
      weekDay: 3,
      startTime: '09:30',
      endTime: '11:00',
      validFrom: '2026-11-04',
      validUntil: marks.validUntil ?? null,
      generatedUntil: marks.rule ?? null,
      congregationId,
    },
  })
  const event = (day: string, data: object = {}) =>
    tx.event.create({
      data: {
        name: 'Prédication',
        templateId: kind.id,
        origin: 'job',
        recurrenceRuleId: rule.id,
        occurrenceDay: day,
        startDate: combineLocalDateTime(day, '09:30', PARIS),
        endDate: combineLocalDateTime(day, '11:00', PARIS),
        congregationId,
        ...data,
      },
    })
  const coming = (id = rule.id) => repetitionComing(tx, id, '2026-12-01', { congregationId, timeZone: PARIS })
  return { kind: kind.id, rule: rule.id, event, coming }
}

describe('repetitionComing', () => {
  it('lists its coming events with what each is to it, in order, none gone by', async () => {
    const coming = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-11-25')
      const counted = await f.event('2026-12-23')
      await tx.attendance.create({ data: { eventId: counted.id, inPerson: 1, congregationId } })
      await f.event('2026-12-16', { changedOnce: true })
      await f.event('2026-12-09', { contentChangedAt: new Date() })
      await f.event('2026-12-02')
      await f.event('2026-12-30', { origin: 'manual' })
      return f.coming()
    })
    expect(coming.events.map(event => [event.occurrenceDay, event.state])).toEqual([
      ['2026-12-02', 'untouched'],
      ['2026-12-09', 'prepared'],
      ['2026-12-16', 'own'],
      ['2026-12-23', 'counted'],
      ['2026-12-30', 'prepared'],
    ])
  })

  // Its own mark, never its kind's, which nothing reads (8a-3a) nor writes (8a-3b).
  it('names the days deleted, up to its own mark and to its end, never its kind’s mark', async () => {
    const read = (marks: Marks, second = false) =>
      inCongregation(async (tx, congregationId) => {
        const f = await fixture(tx, congregationId, marks)
        if (second) {
          await tx.recurrenceRule.create({
            data: {
              eventKindId: f.kind,
              weekDay: 1,
              startTime: '09:30',
              endTime: '11:00',
              validFrom: '2026-11-04',
              congregationId,
            },
          })
        }
        await f.event('2026-12-09')
        return (await f.coming()).deleted
      })
    expect(await read({ rule: '2026-12-17' })).toEqual(['2026-12-02', '2026-12-16'])
    expect(await read({ kind: '2026-12-17' })).toEqual([])
    expect(await read({ rule: '2026-12-17' }, true)).toEqual(['2026-12-02', '2026-12-16'])
    expect(await read({ rule: '2026-12-17', validUntil: '2026-12-10' })).toEqual(['2026-12-02'])
    expect(await read({})).toEqual([])
  })

  // One that stayed when its repetition changed stands for that week's new day, wherever it sits: the week is not deleted.
  it('names no day deleted whose event stayed on another', async () => {
    const deleted = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { rule: '2026-12-17' })
      await f.event('2026-12-02', { startDate: combineLocalDateTime('2026-12-03', '19:00', PARIS), changedOnce: true })
      await f.event('2026-12-09')
      return (await f.coming()).deleted
    })
    expect(deleted).toEqual(['2026-12-16'])
  })

  // One with counts, or begun, keeps standing for its own day: the repetition it took over's, or its own former weekday's.
  it('names no day deleted whose week’s event kept its own day', async () => {
    const deleted = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-01' })
      const next = await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 5,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2026-12-02',
          generatedUntil: '2026-12-25',
          congregationId,
        },
      })
      await f.event('2026-12-02')
      await f.event('2026-12-09')
      await f.event('2026-12-15', { recurrenceRuleId: next.id })
      return (await f.coming(next.id)).deleted
    })
    expect(deleted).toEqual(['2026-12-25'])
  })

  it('reads the whole week of the date it lists from', async () => {
    const deleted = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { rule: '2026-12-09' })
      // Held on the Monday, before the Tuesday the form lists from.
      await f.event('2026-11-30')
      return (await f.coming()).deleted
    })
    expect(deleted).toEqual(['2026-12-09'])
  })

  it('gives the kind’s events no repetition holds, and nothing of another congregation’s repetition', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-07', { recurrenceRuleId: null, occurrenceDay: null, origin: 'manual' })
      return { own: await f.coming(), other: await f.coming(f.rule + 1_000_000) }
    })
    expect(o.own.taken).toMatchObject([{ startDate: combineLocalDateTime('2026-12-07', '09:30', PARIS) }])
    expect(o.other).toEqual({ events: [], taken: [], deleted: [] })
  })
})
