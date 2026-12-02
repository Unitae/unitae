import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { combineLocalDateTime } from '~/shared/utils/event-time'

// The « Répétitions » page's list (plan 7d-2c, spec D56), read under the runtime role: every repetition by kind, a
// change to come on the row of the repetition it follows, ended ones on request, and how many coming events each holds.
// Each case in a congregation of its own, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { listRepetitions } = await import('./repetitions.queries')

const PARIS = 'Europe/Paris'
const TODAY = '2026-12-02'

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `repetitions-${process.pid}-${Date.now()}-${seq++}`
      const congregationId = (
        await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: PARIS } })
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

async function kind(tx: Tx, congregationId: number, name: string, color = '#3366ff') {
  return (await tx.eventTemplate.create({ data: { name, key: `kind-${seq++}`, color, congregationId } })).id
}

interface RuleInput {
  weekDay: number
  startTime: string
  endTime: string
  validFrom?: string
  validUntil?: string | null
  name?: string | null
}

async function rule(tx: Tx, congregationId: number, eventKindId: number, input: RuleInput) {
  return (
    await tx.recurrenceRule.create({
      data: { validFrom: '2026-11-01', ...input, eventKindId, congregationId },
    })
  ).id
}

async function linkedEvent(
  tx: Tx,
  congregationId: number,
  link: { kindId: number; ruleId: number; day: string; changedOnce?: boolean },
) {
  await tx.event.create({
    data: {
      name: 'Réunion',
      templateId: link.kindId,
      origin: 'job',
      recurrenceRuleId: link.ruleId,
      occurrenceDay: link.day,
      changedOnce: link.changedOnce ?? false,
      startDate: combineLocalDateTime(link.day, '09:30', PARIS),
      endDate: combineLocalDateTime(link.day, '11:00', PARIS),
      congregationId,
    },
  })
}

const list = (tx: Tx, congregationId: number, options: { kinds?: number[] | null; includeEnded?: boolean } = {}) =>
  listRepetitions(tx, {
    congregationId,
    today: TODAY,
    kinds: options.kinds ?? null,
    includeEnded: options.includeEnded ?? false,
  })

describe('listRepetitions', () => {
  it('groups the repetitions by kind, each kind in name order and its rows from Monday to Sunday then by hour', async () => {
    const groups = await inCongregation(async (tx, congregationId) => {
      const preaching = await kind(tx, congregationId, 'Réunion pour la prédication', '#22aa55')
      const weekend = await kind(tx, congregationId, 'Réunion du week-end')
      await rule(tx, congregationId, preaching, {
        weekDay: 0,
        startTime: '09:00',
        endTime: '09:30',
        name: 'Par groupe',
      })
      await rule(tx, congregationId, preaching, { weekDay: 3, startTime: '17:45', endTime: '18:45' })
      await rule(tx, congregationId, preaching, { weekDay: 3, startTime: '09:30', endTime: '11:00' })
      await rule(tx, congregationId, preaching, { weekDay: 1, startTime: '17:45', endTime: '18:45' })
      await rule(tx, congregationId, weekend, { weekDay: 0, startTime: '10:00', endTime: '11:45' })
      // A kind without a repetition is not listed.
      await kind(tx, congregationId, 'Assemblée')
      return list(tx, congregationId)
    })

    expect(groups.map(group => [group.kind.name, group.kind.color])).toEqual([
      ['Réunion du week-end', '#3366ff'],
      ['Réunion pour la prédication', '#22aa55'],
    ])
    expect(groups[1]?.rows.map(row => [row.weekDay, row.startTime, row.name])).toEqual([
      [1, '17:45', null],
      [3, '09:30', null],
      [3, '17:45', null],
      [0, '09:00', 'Par groupe'],
    ])
  })

  it('lists only the kinds asked for: a kind’s responsible sees their own', async () => {
    const groups = await inCongregation(async (tx, congregationId) => {
      const mine = await kind(tx, congregationId, 'Nettoyage')
      const other = await kind(tx, congregationId, 'Réunion de semaine')
      await rule(tx, congregationId, mine, { weekDay: 1, startTime: '18:00', endTime: '19:00' })
      await rule(tx, congregationId, other, { weekDay: 4, startTime: '19:00', endTime: '20:45' })
      return {
        mine: await list(tx, congregationId, { kinds: [mine] }),
        none: await list(tx, congregationId, { kinds: [] }),
      }
    })

    expect(groups.mine.map(group => group.kind.name)).toEqual(['Nettoyage'])
    expect(groups.none).toEqual([])
  })

  it('leaves out an ended repetition unless asked, and says it ended', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const k = await kind(tx, congregationId, 'Réunion de semaine')
      await rule(tx, congregationId, k, { weekDay: 2, startTime: '19:00', endTime: '20:45', validUntil: '2026-11-24' })
      // Ending today is still in force today.
      await rule(tx, congregationId, k, { weekDay: 4, startTime: '19:00', endTime: '20:45', validUntil: TODAY })
      return {
        shown: await list(tx, congregationId),
        all: await list(tx, congregationId, { includeEnded: true }),
      }
    })

    expect(outcome.shown[0]?.rows.map(row => [row.weekDay, row.ended])).toEqual([[4, false]])
    expect(outcome.all[0]?.rows.map(row => [row.weekDay, row.ended])).toEqual([
      [2, true],
      [4, false],
    ])
  })

  it('shows a change to come on the row of the repetition it takes over from, not as a row of its own', async () => {
    const groups = await inCongregation(async (tx, congregationId) => {
      const k = await kind(tx, congregationId, 'Réunion pour la prédication')
      await rule(tx, congregationId, k, {
        weekDay: 3,
        startTime: '09:30',
        endTime: '11:00',
        validFrom: '2026-11-04',
        validUntil: '2026-12-08',
      })
      await rule(tx, congregationId, k, {
        weekDay: 3,
        startTime: '10:00',
        endTime: '11:30',
        validFrom: '2026-12-09',
        name: 'Salle du Royaume',
      })
      return list(tx, congregationId)
    })

    expect(groups[0]?.rows).toHaveLength(1)
    expect(groups[0]?.rows[0]).toMatchObject({
      startTime: '09:30',
      validFrom: '2026-11-04',
      validUntil: '2026-12-08',
      next: { validFrom: '2026-12-09', weekDay: 3, startTime: '10:00', endTime: '11:30', name: 'Salle du Royaume' },
    })
  })

  it('lists a repetition starting later with no repetition before it as a row of its own', async () => {
    const groups = await inCongregation(async (tx, congregationId) => {
      const k = await kind(tx, congregationId, 'Réunion pour la prédication')
      await rule(tx, congregationId, k, { weekDay: 5, startTime: '09:30', endTime: '11:00', validFrom: '2027-01-08' })
      return list(tx, congregationId)
    })

    expect(groups[0]?.rows.map(row => [row.validFrom, row.next])).toEqual([['2027-01-08', null]])
  })

  it('counts each repetition’s coming events, and those changed on their own', async () => {
    const groups = await inCongregation(async (tx, congregationId) => {
      const k = await kind(tx, congregationId, 'Réunion pour la prédication')
      const wednesday = await rule(tx, congregationId, k, { weekDay: 3, startTime: '09:30', endTime: '11:00' })
      const thursday = await rule(tx, congregationId, k, { weekDay: 4, startTime: '09:30', endTime: '11:00' })
      // Past: not counted.
      await linkedEvent(tx, congregationId, { kindId: k, ruleId: wednesday, day: '2026-11-25' })
      // Today and after.
      await linkedEvent(tx, congregationId, { kindId: k, ruleId: wednesday, day: TODAY })
      await linkedEvent(tx, congregationId, { kindId: k, ruleId: wednesday, day: '2026-12-09', changedOnce: true })
      await linkedEvent(tx, congregationId, { kindId: k, ruleId: wednesday, day: '2026-12-16' })
      await linkedEvent(tx, congregationId, { kindId: k, ruleId: thursday, day: '2026-12-03' })
      return list(tx, congregationId)
    })

    expect(groups[0]?.rows.map(row => [row.weekDay, row.upcomingEvents, row.ownEvents])).toEqual([
      [3, 3, 1],
      [4, 1, 0],
    ])
  })
})
