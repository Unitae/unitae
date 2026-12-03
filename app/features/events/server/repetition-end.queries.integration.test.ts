import { afterAll, describe, expect, it } from 'vitest'
import {
  inCongregation as inOwnCongregation,
  NOW,
  PARIS,
  stoppable,
  stoppableDb,
  type Tx,
} from '~/tests/fixtures/stoppable-repetition'

// What « Arrêter… » shows (plan 7d-3b-1): the repetition and its changes to come, its coming events, and the people each
// would tell. Under the runtime role, rolled back.

const testDb = stoppableDb()
const { repetitionEnd } = await import('./repetition-end.queries')

afterAll(async () => {
  await testDb.$disconnect()
})

const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)
const read = (tx: Tx, rule: number, congregationId: number) =>
  repetitionEnd(tx, rule, { congregationId, timeZone: PARIS, now: NOW })

describe('repetitionEnd', () => {
  it('lists the coming events with the people each would tell, the repetition’s own named once apart', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await f.event('2026-11-25')
      await f.event('2026-12-09')
      await f.event('2026-12-16', { assignee: f.julien.member })
      await f.event('2026-12-30', { assignee: f.julien.member, status: 'draft' })
      return { f, end: await read(tx, f.rule, congregationId) }
    })
    expect(o.end?.kindId).toBe(o.f.kind)
    expect(o.end?.events.map(event => [event.occurrenceDay, event.told])).toEqual([
      ['2026-12-09', []],
      ['2026-12-16', [o.f.julien.member]],
      ['2026-12-30', []],
    ])
    expect(o.end?.chain).toEqual([
      {
        id: o.f.rule,
        weekDay: 3,
        validFrom: '2026-11-04',
        validUntil: null,
        named: [o.f.alain.member],
        unheard: [],
      },
    ])
  })

  it('reads its change to come and its events, and counts nobody without an account', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, { validUntil: '2026-12-31' })
      const silent = await tx.member.create({ data: { firstname: 'A', lastname: 'SANS COMPTE', congregationId } })
      const next = await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 3,
          startTime: '10:00',
          endTime: '11:30',
          validFrom: '2027-01-01',
          assignees: { [f.conductor]: silent.id },
          congregationId,
        },
      })
      await f.event('2026-12-16', { assignee: silent.id })
      await f.event('2027-01-06', { rule: next.id, assignee: f.julien.member })
      return { f, next: next.id, end: await read(tx, f.rule, congregationId) }
    })
    expect(o.end?.chain.map(rule => [rule.id, rule.named])).toEqual([
      [o.f.rule, [o.f.alain.member]],
      [o.next, []],
    ])
    expect(o.end?.events.map(event => [event.occurrenceDay, event.told])).toEqual([
      ['2026-12-16', []],
      ['2027-01-06', [o.f.julien.member]],
    ])
  })

  it('gives nothing of another congregation’s repetition', async () => {
    const end = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      return read(tx, f.rule, congregationId + 1_000_000)
    })
    expect(end).toBeNull()
  })
})
