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
const { shownStops } = await import('./notifications.server')
const { repetitionEnd } = await import('./repetition-end.queries')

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
    // One notice; its change, at another hour, was announced apart: it says that too.
    expect(
      o.notices.map(notice => [notice.recipientId, shownStops(notice.payload.stopped).map(stop => stop.lastDay)]),
    ).toEqual([[o.f.alain.account, ['8 déc.', null]]])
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

  /** A change to come, on Wednesdays 10:00 from the new year, naming the same person. */
  const changeToCome = (tx: Tx, f: Fixture) =>
    tx.recurrenceRule.create({
      data: {
        eventKindId: f.kind,
        weekDay: 3,
        startTime: '10:00',
        endTime: '11:30',
        validFrom: '2027-01-01',
        assignees: { [f.conductor]: f.alain.member },
        congregationId: f.congregationId,
      },
    })
  const toldStops = async (tx: Tx) =>
    (await noticesOf(tx)).map(notice => [notice.type, notice.recipientId, shownStops(notice.payload.stopped ?? [])])

  it('the new last day when it is moved later before the notice left', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await end(tx, f, '2026-12-08')
      await end(tx, f, '2026-12-31')
      return { f, told: await toldStops(tx) }
    })
    expect(o.told).toEqual([
      [
        'programme.assignment.cancelled',
        o.f.alain.account,
        [{ ruleId: o.f.rule, when: 'chaque mercredi à 09:30', duties: 'Conducteur', lastDay: '31 déc.' }],
      ],
    ])
  })

  it('that its change never takes place when it goes on after all', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-31' })
      const next = await changeToCome(tx, f)
      await end(tx, f, '2026-12-08')
      await end(tx, f, null)
      return { f, next: next.id, told: await toldStops(tx) }
    })
    expect(o.told).toEqual([
      [
        'programme.assignment.cancelled',
        o.f.alain.account,
        [
          {
            ruleId: o.next,
            when: 'chaque mercredi à 10:00',
            duties: 'Conducteur',
            lastDay: null,
          },
        ],
      ],
    ])
  })

  it('that it stops on the eve of a change that no longer takes place, and the change with it', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-31' })
      const next = await changeToCome(tx, f)
      // Just named by the change: not told of it yet.
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: next.id }, f.alain.account)
      const preview = await repetitionEnd(tx, f.rule, { congregationId, timeZone: PARIS, now: NOW })
      await end(tx, f, '2026-12-31')
      return { f, next: next.id, preview, told: await toldStops(tx) }
    })
    expect(o.told).toEqual([
      [
        'programme.assignment.cancelled',
        o.f.alain.account,
        [
          { ruleId: o.f.rule, when: 'chaque mercredi à 09:30', duties: 'Conducteur', lastDay: '31 déc.' },
          { ruleId: o.next, when: 'chaque mercredi à 10:00', duties: 'Conducteur', lastDay: null },
        ],
      ],
    ])
    // A change replaces what its people know: none of them is taken for not told yet.
    expect(o.preview?.chain.map(rule => [rule.named.length, rule.unheard.length])).toEqual([
      [1, 0],
      [1, 0],
    ])
  })

  it('someone told before and about to be told again that it never takes place', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2027-01-06', generatedUntil: null })
      // Old enough for its first notice to have left; its hours changed since, and the second one waits.
      await tx.recurrenceRule.update({
        where: { id: f.rule },
        data: { createdAt: new Date(NOW.getTime() - 3_600_000) },
      })
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: f.rule }, f.alain.account)
      const preview = await repetitionEnd(tx, f.rule, { congregationId, timeZone: PARIS, now: NOW })
      await end(tx, f, '2026-11-30')
      return { f, preview, told: await toldStops(tx) }
    })
    expect(o.told.map(([type, recipient]) => [type, recipient])).toEqual([
      ['programme.assignment.cancelled', o.f.alain.account],
    ])
    expect(o.preview?.chain[0]?.unheard).toEqual([])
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
      const before = (await noticesOf(tx)).filter(notice => notice.recipientId === f.julien.account).length
      await end(tx, f, '2026-12-08')
      return { f, before, after: (await noticesOf(tx)).filter(notice => notice.recipientId === f.julien.account) }
    })
    expect(o.before).toBe(2)
    expect(o.after).toEqual([])
  })

  // Created by mistake on a Monday for Wednesdays, stopped at once: what was to be announced is not, nor that it stops.
  it('nothing to someone not told yet of a repetition none of whose days came', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-11-30', generatedUntil: null })
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: f.rule }, f.alain.account)
      const preview = await repetitionEnd(tx, f.rule, { congregationId, timeZone: PARIS, now: NOW })
      await end(tx, f, '2026-12-01')
      return { f, preview, told: await toldStops(tx), cancelled: await noticesOf(tx, 'cancelled') }
    })
    expect(o.told).toEqual([])
    expect(o.cancelled.map(notice => notice.type)).toEqual(['programme.assignment.assigned'])
    expect(o.preview?.chain).toMatchObject([{ weekDay: 3, unheard: [o.f.alain.member] }])
  })

  it('both to someone not told yet of one that takes place until then', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-11-30', generatedUntil: null })
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: f.rule }, f.alain.account)
      await end(tx, f, '2026-12-31')
      return (await noticesOf(tx)).map(notice => notice.type)
    })
    expect(o).toEqual(['programme.assignment.assigned', 'programme.assignment.cancelled'])
  })

  it('nothing at all when stopped again before any of its days came', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-11-30', generatedUntil: null })
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: f.rule }, f.alain.account)
      await end(tx, f, '2026-12-31')
      const before = (await noticesOf(tx)).length
      await end(tx, f, '2026-12-01')
      return { before, after: await noticesOf(tx) }
    })
    expect(o.before).toBe(2)
    expect(o.after).toEqual([])
  })

  // Stopped by mistake before any of its days came: what was to be announced is announced after all.
  it('its people, named after all, when it goes on', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validFrom: '2026-11-30', generatedUntil: null })
      await waitingAssigned(tx, congregationId, { type: 'RecurrenceRule', id: f.rule }, f.alain.account)
      await end(tx, f, '2026-12-01')
      await end(tx, f, null)
      return { f, notices: await noticesOf(tx) }
    })
    expect(o.notices.map(notice => [notice.type, notice.recipientId])).toEqual([
      ['programme.assignment.assigned', o.f.alain.account],
    ])
    expect(o.notices[0]?.payload.eventDate).toBe('chaque mercredi à 09:30, à partir du 30 nov.')
  })

  it('someone its change replaces another for, whose new hours were to be told', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const change = { name: null, fieldValues: {}, assignees: { [f.conductor]: f.alain.member }, movePrepared: false }
      const ctx = { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW }
      await changeRepetition(
        tx,
        f.rule,
        { ...change, weekDay: 3, startTime: '10:00', endTime: '11:30', from: '2026-11-30' },
        ctx,
      )
      const next = await tx.recurrenceRule.findFirstOrThrow({
        where: { validFrom: '2026-11-30' },
        select: { id: true },
      })
      await endRepetition(tx, next.id, '2026-11-30', ctx)
      return { f, next: next.id, told: await toldStops(tx) }
    })
    expect(o.told).toEqual([
      [
        'programme.assignment.cancelled',
        o.f.alain.account,
        [{ ruleId: o.next, when: 'chaque mercredi à 10:00', duties: 'Conducteur', lastDay: '30 nov.' }],
      ],
    ])
  })

  // Stopped, then split by a change of its values, then given another end: one end is said, or none.
  it('one end, whatever repetition of its row said it first', async () => {
    const toldOnce = (lastDay: string | null) =>
      inCongregation(async (tx, congregationId) => {
        const f = await fixture(tx, congregationId)
        await end(tx, f, '2026-12-31')
        await changeRepetition(
          tx,
          f.rule,
          {
            weekDay: 3,
            startTime: '09:30',
            endTime: '11:00',
            name: 'Visio',
            fieldValues: {},
            assignees: { [f.conductor]: f.alain.member },
            from: '2026-12-10',
            movePrepared: false,
          },
          { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW },
        )
        await end(tx, f, lastDay)
        return (await toldStops(tx)).map(([, , stops]) =>
          (stops as { lastDay: string | null }[]).map(stop => stop.lastDay),
        )
      })
    expect(await toldOnce('2026-12-20')).toEqual([['20 déc.']])
    expect(await toldOnce('2027-01-20')).toEqual([['20 janv. 2027']])
    expect(await toldOnce(null)).toEqual([])
  })

  it('one end of a change to come stopped twice', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, { validUntil: '2026-12-31' })
      await changeToCome(tx, f)
      await end(tx, f, '2027-01-31')
      await end(tx, f, '2027-01-20')
      return (await toldStops(tx)).map(([, , stops]) =>
        (stops as { lastDay: string | null }[]).map(stop => stop.lastDay),
      )
    })
    expect(o).toEqual([['20 janv. 2027']])
  })

  // Replaced meanwhile, they are not told (D76): what was to be told them of its end is not either.
  it('nothing more to someone it names no longer', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await end(tx, f, '2026-12-31')
      await changeRepetition(
        tx,
        f.rule,
        {
          weekDay: 3,
          startTime: '09:30',
          endTime: '11:00',
          name: null,
          fieldValues: {},
          assignees: { [f.conductor]: f.julien.member },
          from: '2026-12-01',
          movePrepared: false,
        },
        { congregationId, actorId: f.actorId, timeZone: PARIS, now: NOW },
      )
      await end(tx, f, '2026-12-20')
      return { f, cancelled: (await noticesOf(tx)).filter(notice => notice.type === 'programme.assignment.cancelled') }
    })
    expect(o.cancelled.map(notice => notice.recipientId)).toEqual([o.f.julien.account])
  })

  it('nobody for a duty that is gone', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await tx.recurrenceRule.update({
        where: { id: f.rule },
        data: { assignees: { [f.conductor + 1_000_000]: f.julien.member } },
      })
      const preview = await repetitionEnd(tx, f.rule, { congregationId, timeZone: PARIS, now: NOW })
      await end(tx, f, '2026-12-08')
      return { preview, told: await toldStops(tx) }
    })
    expect(o.told).toEqual([])
    expect(o.preview?.chain[0]?.named).toEqual([])
  })
})
