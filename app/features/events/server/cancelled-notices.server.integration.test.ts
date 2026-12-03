import { afterAll, describe, expect, it } from 'vitest'
import {
  type Stoppable as Fixture,
  stoppable as fixture,
  inCongregation as inOwnCongregation,
  NOW,
  noticesOf,
  PARIS,
  stoppableDb,
  type Tx,
  waitingAssigned,
} from '~/tests/fixtures/stoppable-repetition'

// Who is told when a repetition stops (D67, D78): one notice per person. Under the runtime role, rolled back.

const testDb = stoppableDb()
const { changeRepetition } = await import('./change-repetition.server')
const { endRepetition } = await import('./end-repetition.server')

afterAll(async () => {
  await testDb.$disconnect()
})

const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)
const end = (tx: Tx, f: Fixture, lastDay: string | null) =>
  endRepetition(tx, f.rule, lastDay, {
    congregationId: f.congregationId,
    actorId: f.actorId,
    timeZone: PARIS,
    now: NOW,
  })

describe('tellCancelled, when a repetition stops', () => {
  it('each person once: the published assignments that go, and who it names that it stops', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-09')
      await f.event('2026-12-16', { assignee: f.julien.member })
      await f.event('2026-12-23', { assignee: f.julien.member })
      await f.event('2026-12-30', { assignee: f.julien.member, status: 'draft' })
      await end(tx, f, '2026-12-08')
      return { f, notices: await noticesOf(tx) }
    })
    expect(o.notices).toHaveLength(2)
    const [julien, alain] = [o.f.julien.account, o.f.alain.account].map(id =>
      o.notices.find(notice => notice.recipientId === id),
    )
    expect(julien?.type).toBe('programme.assignment.cancelled')
    expect(julien?.payload).toMatchObject({ eventName: 'Prédication', stopped: [], link: '/board' })
    expect(
      julien?.payload.assignments.map((each: { assignmentName: string; date: string }) => [
        each.assignmentName,
        each.date,
      ]),
    ).toEqual([
      ['Conducteur', 'mer. 16 déc. 09:30'],
      ['Conducteur', 'mer. 23 déc. 09:30'],
    ])
    expect(alain?.payload.assignments).toEqual([])
    expect(alain?.payload.stopped).toEqual([
      { ruleId: o.f.rule, when: 'chaque mercredi à 09:30', duties: 'Conducteur', lastDay: '8 déc.' },
    ])
  })

  it('once someone it and its change to come both name, and nobody without an account', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-31' })
      const silent = await tx.member.create({ data: { firstname: 'A', lastname: 'SANS COMPTE', congregationId } })
      await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 3,
          startTime: '10:00',
          endTime: '11:30',
          validFrom: '2027-01-01',
          assignees: { [f.conductor]: f.alain.member },
          congregationId,
        },
      })
      await f.event('2026-12-16', { assignee: silent.id })
      await tx.recurrenceRule.update({
        where: { id: f.rule },
        data: { assignees: { [f.conductor]: f.alain.member, [f.conductor + 1_000_000]: silent.id } },
      })
      await end(tx, f, '2026-12-08')
      return { f, notices: await noticesOf(tx) }
    })
    expect(o.notices.map(notice => [notice.recipientId, notice.payload.stopped.length])).toEqual([
      [o.f.alain.account, 1],
    ])
  })

  it('nobody of an assignment not announced yet, whose notice is cancelled', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const event = await f.event('2026-12-16', { assignee: f.julien.member })
      await waitingAssigned(tx, congregationId, { type: 'Item', id: event.item }, f.julien.account)
      await end(tx, f, '2026-12-08')
      return { f, notices: await noticesOf(tx), cancelled: await noticesOf(tx, 'cancelled') }
    })
    expect(o.notices.map(notice => notice.recipientId)).toEqual([o.f.alain.account])
    expect(o.cancelled.map(notice => notice.type)).toEqual(['programme.assignment.assigned'])
  })

  it('a person moved within the half hour only that it is cancelled, on the date they know', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-16', { assignee: f.julien.member })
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
          from: '2026-12-14',
          movePrepared: true,
        },
        { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW },
      )
      const waiting = (await noticesOf(tx)).map(notice => notice.type)
      await end(tx, f, '2026-12-08')
      return { f, waiting, notices: (await noticesOf(tx)).filter(notice => notice.recipientId === f.julien.account) }
    })
    expect(o.waiting).toContain('programme.assignment.moved')
    expect(o.notices.map(notice => notice.type)).toEqual(['programme.assignment.cancelled'])
    expect(o.notices[0]?.payload.assignments).toMatchObject([{ date: 'mer. 16 déc. 09:30' }])
  })

  it('once when stopped again before the notice left, and not at all that it stops when it goes on', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-16', { assignee: f.julien.member })
      await f.event('2026-12-09', { assignee: f.julien.member })
      await end(tx, f, '2026-12-13')
      await end(tx, f, '2026-12-07')
      const both = await noticesOf(tx)
      await end(tx, f, null)
      return { f, both, after: await noticesOf(tx) }
    })
    const of = (list: typeof o.both, account: number) => list.filter(notice => notice.recipientId === account)
    expect(of(o.both, o.f.julien.account).map(notice => notice.payload.assignments.length)).toEqual([2])
    expect(of(o.both, o.f.alain.account).map(notice => notice.payload.stopped)).toEqual([
      [{ ruleId: o.f.rule, when: 'chaque mercredi à 09:30', duties: 'Conducteur', lastDay: '7 déc.' }],
    ])
    // Julien’s dates are gone all the same; Alain has nothing left to be told.
    expect(o.after.map(notice => notice.recipientId)).toEqual([o.f.julien.account])
  })

  it('who a repetition that never takes place names that it does not, unless they were about to be told of it', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2027-01-06', generatedUntil: null })
      const second = await fixture(tx, congregationId, { validFrom: '2027-01-06', generatedUntil: null })
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: second.rule }, second.alain.account)
      await end(tx, f, '2026-11-30')
      await end(tx, second, '2026-11-30')
      return { f, second, notices: await noticesOf(tx) }
    })
    expect(o.notices.map(notice => [notice.recipientId, notice.payload.stopped])).toEqual([
      [o.f.alain.account, [{ ruleId: o.f.rule, when: 'chaque mercredi à 09:30', duties: 'Conducteur', lastDay: null }]],
    ])
  })
})
