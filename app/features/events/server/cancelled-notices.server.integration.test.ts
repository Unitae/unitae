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

// Who is told when a repetition stops (D67, D78): one notice per person, with the dates that go. Under the runtime role,
// rolled back.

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

const datesOf = (notice: { payload: { assignments: { assignmentName: string; date: string }[] } } | undefined) =>
  notice?.payload.assignments.map(each => `${each.assignmentName} ${each.date}`)

const CHANGE = {
  weekDay: 4,
  startTime: '10:00',
  endTime: '11:30',
  name: null,
  fieldValues: {},
  from: '2026-12-14',
  movePrepared: true,
}

describe('tellCancelled, when a repetition stops', () => {
  it('each person once, whom it names among them: the dates of theirs that go from published schedules', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const silent = await tx.member.create({ data: { firstname: 'A', lastname: 'SANS COMPTE', congregationId } })
      await f.event('2026-12-09')
      await f.event('2026-12-16', { assignee: f.julien.member })
      await f.event('2026-12-23')
      await f.event('2026-12-30', { assignee: f.julien.member, status: 'draft' })
      await f.event('2027-01-06', { assignee: silent.id })
      await end(tx, f, '2026-12-08')
      return { f, notices: await noticesOf(tx) }
    })
    expect(o.notices.map(notice => notice.type)).toEqual([
      'programme.assignment.cancelled',
      'programme.assignment.cancelled',
    ])
    const of = (account: number) => o.notices.find(notice => notice.recipientId === account)
    expect(of(o.f.alain.account)?.payload).toMatchObject({ eventName: 'Prédication', link: '/board' })
    expect(datesOf(of(o.f.alain.account))).toEqual(['Conducteur mer. 9 déc. 09:30', 'Conducteur mer. 23 déc. 09:30'])
    expect(datesOf(of(o.f.julien.account))).toEqual(['Conducteur mer. 16 déc. 09:30'])
  })

  it('nobody of an assignment not announced yet, whose notice is cancelled', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const event = await f.event('2026-12-16', { assignee: f.julien.member })
      await waitingAssigned(tx, congregationId, { type: 'Item', id: event.item }, f.julien.account)
      await end(tx, f, '2026-12-08')
      return { notices: await noticesOf(tx), cancelled: await noticesOf(tx, 'cancelled') }
    })
    expect(o.notices).toEqual([])
    expect(o.cancelled.map(notice => notice.type)).toEqual(['programme.assignment.assigned'])
  })

  it('a person moved within the half hour only that it is cancelled, on the date they know', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-16', { assignee: f.julien.member })
      await changeRepetition(
        tx,
        f.rule,
        { ...CHANGE, assignees: { [f.conductor]: f.alain.member } },
        { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW },
      )
      const before = (await noticesOf(tx)).filter(notice => notice.recipientId === f.julien.account)
      await end(tx, f, '2026-12-08')
      return { f, before, after: (await noticesOf(tx)).filter(notice => notice.recipientId === f.julien.account) }
    })
    expect(o.before.map(notice => notice.type)).toEqual(['programme.assignment.moved'])
    expect(o.after.map(notice => notice.type)).toEqual(['programme.assignment.cancelled'])
    expect(datesOf(o.after[0])).toEqual(['Conducteur mer. 16 déc. 09:30'])
  })

  // Published and moved within the half hour, then stopped: neither the assignment nor its move was ever told.
  it('nothing of a move whose event goes, to someone who had not heard of it', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const event = await f.event('2026-12-16', { assignee: f.julien.member })
      await waitingAssigned(tx, congregationId, { type: 'Item', id: event.item }, f.julien.account)
      await changeRepetition(
        tx,
        f.rule,
        { ...CHANGE, assignees: { [f.conductor]: f.alain.member } },
        { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW },
      )
      const before = (await noticesOf(tx)).filter(notice => notice.recipientId === f.julien.account).length
      await end(tx, f, '2026-12-08')
      return { f, before, after: (await noticesOf(tx)).filter(notice => notice.recipientId === f.julien.account) }
    })
    expect(o.before).toBe(2)
    expect(o.after).toEqual([])
  })

  it('all of it in one notice when stopped again before it left, its other repetitions’ too', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-31' })
      const next = await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          validFrom: '2027-01-01',
          congregationId,
        },
      })
      await f.event('2026-12-16')
      await f.event('2027-01-06', { rule: next.id })
      await f.event('2027-01-13', { rule: next.id })
      await endRepetition(tx, next.id, '2027-01-10', { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW })
      await end(tx, f, '2026-12-31')
      await end(tx, f, '2026-12-08')
      return (await noticesOf(tx)).map(datesOf)
    })
    expect(o).toEqual([
      ['Conducteur mer. 13 janv. 09:30', 'Conducteur mer. 6 janv. 09:30', 'Conducteur mer. 16 déc. 09:30'],
    ])
  })

  // Moved later or removed, an end is told to nobody (user, 2026-12-03): the dates that went are gone all the same.
  it('nothing more when it goes on after all', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await f.event('2026-12-16')
      await end(tx, f, '2026-12-08')
      const before = await noticesOf(tx)
      await end(tx, f, null)
      return { before, after: await noticesOf(tx) }
    })
    expect(o.before.map(datesOf)).toEqual([['Conducteur mer. 16 déc. 09:30']])
    expect(o.after).toEqual(o.before)
  })

  it('nothing of one that never takes place, announced no more', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-11-30', generatedUntil: null })
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: f.rule }, f.alain.account)
      await end(tx, f, '2026-12-01')
      return { notices: await noticesOf(tx), cancelled: await noticesOf(tx, 'cancelled') }
    })
    expect(o.notices).toEqual([])
    expect(o.cancelled.map(notice => notice.type)).toEqual(['programme.assignment.assigned'])
  })

  it('that someone is named in it all the same, when it takes place until then', async () => {
    const notices = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-11-30', generatedUntil: null })
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: f.rule }, f.alain.account)
      await end(tx, f, '2026-12-31')
      return noticesOf(tx)
    })
    expect(notices.map(notice => notice.type)).toEqual(['programme.assignment.assigned'])
  })
})
