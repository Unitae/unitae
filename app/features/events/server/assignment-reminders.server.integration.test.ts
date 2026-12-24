import { afterAll, describe, expect, it } from 'vitest'
import { startOfDay } from '~/shared/utils/calendar-day'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import {
  inCongregation as inOwnCongregation,
  noticesOf,
  PARIS,
  type Stoppable,
  stoppable,
  stoppableDb,
  type Tx,
  waitingAssigned,
} from '~/tests/fixtures/stoppable-repetition'
import { unpublishSchedule } from './schedule-status.server'

// The evening's reminder of tomorrow's own assignments: who gets one, once, and what it says. Under the runtime role,
// rolled back.

const testDb = stoppableDb()
const { remindTomorrowsAssignments } = await import('./assignment-reminders.server')

afterAll(async () => {
  await testDb.$disconnect()
})

/** Wednesday 16 December 2026, 18:00 in Paris: the evening before Thursday 17. */
const EVENING = new Date('2026-12-16T17:00:00Z')
const TOMORROW = '2026-12-17'

const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)
const remind = async (tx: Tx, f: Stoppable, now = EVENING) => {
  const run = await remindTomorrowsAssignments(tx, { congregationId: f.congregationId, timeZone: PARIS, now })
  expect(run.failed).toBe(0)
  return run.sent
}

/** A meeting of tomorrow with a programme of parts: Alain gives a part, Julien his assistant. */
const partsEvent = async (tx: Tx, f: Stoppable, at: { hour?: string; allDay?: boolean; name?: string } = {}) => {
  const startDate = at.allDay ? startOfDay(TOMORROW, PARIS) : combineLocalDateTime(TOMORROW, at.hour ?? '19:00', PARIS)
  const event = await tx.event.create({
    data: {
      name: at.name ?? 'Réunion de semaine',
      allDay: at.allDay ?? false,
      startDate,
      endDate: new Date(startDate.getTime() + 3_600_000),
      congregationId: f.congregationId,
    },
  })
  const schedule = await tx.schedule.create({
    data: {
      eventId: event.id,
      kind: 'programme',
      name: 'Programme',
      status: 'published',
      congregationId: f.congregationId,
    },
  })
  const item = await tx.item.create({
    data: {
      name: 'Lecture',
      eventId: event.id,
      scheduleId: schedule.id,
      assigneeId: f.alain.member,
      assistantId: f.julien.member,
      congregationId: f.congregationId,
    },
  })
  return { id: event.id, item: item.id }
}
/** Another repetition of the same kind: a repetition makes one event a day. */
const otherRule = async (tx: Tx, f: Stoppable) =>
  (
    await tx.recurrenceRule.create({
      data: {
        eventKindId: f.kind,
        weekDay: 4,
        startTime: '14:00',
        endTime: '15:00',
        validFrom: '2026-11-04',
        fieldValues: {},
        assignees: {},
        congregationId: f.congregationId,
      },
    })
  ).id
const reminders = async (tx: Tx) =>
  (await noticesOf(tx)).filter(notice => notice.type === 'programme.assignment.reminder')

describe('remindTomorrowsAssignments', () => {
  it('reminds each person of their assignments of tomorrow, once, in published schedules only', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await f.event(TOMORROW)
      // Just after midnight tomorrow is tomorrow; tonight and the day after are not.
      await f.event(TOMORROW, { hour: '00:30', assignee: f.julien.member, rule: await otherRule(tx, f) })
      await f.event('2026-12-16', { hour: '20:00' })
      await f.event('2026-12-18')
      await f.event(TOMORROW, { hour: '19:00', status: 'draft', rule: await otherRule(tx, f) })
      const sent = await remind(tx, f)
      const again = await remind(tx, f, new Date('2026-12-16T18:00:00Z'))
      return { f, sent, again, notices: await reminders(tx) }
    })
    expect(o.sent).toBe(2)
    expect(o.again).toBe(0)
    expect(o.notices.map(notice => notice.recipientId).sort()).toEqual([o.f.alain.account, o.f.julien.account].sort())
    const alain = o.notices.find(notice => notice.recipientId === o.f.alain.account)
    expect(alain?.payload).toMatchObject({
      timeZone: PARIS,
      assignments: [
        {
          eventName: 'Prédication',
          assignmentName: 'Conducteur',
          role: 'servant',
          startsAt: '2026-12-17T08:30:00.000Z',
          allDay: false,
        },
      ],
    })
  })

  it('reminds nobody before the evening', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await f.event(TOMORROW)
      return { sent: await remind(tx, f, new Date('2026-12-16T16:59:00Z')), notices: await reminders(tx) }
    })
    expect(o.sent).toBe(0)
    expect(o.notices).toEqual([])
  })

  // A group's duty: its overseer and assistant get their own reminder (another type, its own choice), apart from their
  // own assignments'.
  it('reminds a group’s overseer and assistant of its duty, apart from their own assignments', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const event = await f.event(TOMORROW)
      await f.event(TOMORROW, { hour: '14:00', rule: await otherRule(tx, f) })
      const group = await tx.publisherGroup.create({
        data: { name: 'Nord', adress: '', responsibleId: f.alain.member, deputyId: f.julien.member, congregationId },
      })
      await tx.item.update({ where: { id: event.item }, data: { assigneeId: null, assigneeGroupId: group.id } })
      const sent = await remind(tx, f)
      const again = await remind(tx, f, new Date('2026-12-16T19:00:00Z'))
      return { f, sent, again, notices: await noticesOf(tx) }
    })
    expect(o.sent).toBe(3)
    expect(o.again).toBe(0)
    const kinds = o.notices.map(notice => [notice.type, notice.recipientId]).sort()
    expect(kinds).toEqual(
      [
        ['programme.assignment.reminder', o.f.alain.account],
        ['programme.group-duty.reminder', o.f.alain.account],
        ['programme.group-duty.reminder', o.f.julien.account],
      ].sort(),
    )
    const julien = o.notices.find(notice => notice.recipientId === o.f.julien.account)
    expect(julien?.payload.assignments).toMatchObject([{ assignmentName: 'Conducteur', group: 'Nord' }])
  })

  // Once an evening of each kind: reminded of their own at 18:00, a leader is still reminded of a group's duty
  // published later that evening.
  it('reminds of a group’s duty a leader already reminded of their own that evening', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await f.event(TOMORROW, { hour: '14:00', rule: await otherRule(tx, f) })
      const duty = await f.event(TOMORROW, { status: 'draft' })
      const group = await tx.publisherGroup.create({
        data: { name: 'Nord', adress: '', responsibleId: f.alain.member, deputyId: f.julien.member, congregationId },
      })
      await tx.item.update({ where: { id: duty.item }, data: { assigneeId: null, assigneeGroupId: group.id } })
      const first = await remind(tx, f)
      await tx.schedule.update({ where: { id: duty.schedule }, data: { status: 'published' } })
      const later = await remind(tx, f, new Date('2026-12-16T19:00:00Z'))
      return { f, first, later, notices: await noticesOf(tx) }
    })
    expect({ first: o.first, later: o.later }).toEqual({ first: 1, later: 2 })
    const kinds = o.notices.map(notice => [notice.type, notice.recipientId]).sort()
    expect(kinds).toEqual(
      [
        ['programme.assignment.reminder', o.f.alain.account],
        ['programme.group-duty.reminder', o.f.alain.account],
        ['programme.group-duty.reminder', o.f.julien.account],
      ].sort(),
    )
  })

  // As for one's own: told of the group's duty today, its leader is not reminded of it.
  it('leaves out a group’s duty its leader was told of today', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const event = await f.event(TOMORROW)
      const group = await tx.publisherGroup.create({
        data: { name: 'Nord', adress: '', responsibleId: f.alain.member, deputyId: f.julien.member, congregationId },
      })
      await tx.item.update({ where: { id: event.item }, data: { assigneeId: null, assigneeGroupId: group.id } })
      await waitingAssigned(tx, congregationId, { type: 'Item', id: event.item }, f.alain.account)
      return { f, sent: await remind(tx, f), notices: await noticesOf(tx) }
    })
    expect(o.sent).toBe(1)
    expect(o.notices.filter(notice => notice.type === 'programme.group-duty.reminder').map(n => n.recipientId)).toEqual(
      [o.f.julien.account],
    )
  })

  // Told of it today, sent or still waiting: a reminder right after the news says nothing new.
  it('leaves out an assignment its person was told of today', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const told = await f.event(TOMORROW)
      await f.event(TOMORROW, { hour: '14:00', rule: await otherRule(tx, f) })
      await waitingAssigned(tx, congregationId, { type: 'Item', id: told.item }, f.alain.account)
      return { f, sent: await remind(tx, f), notices: await reminders(tx) }
    })
    expect(o.sent).toBe(1)
    expect(o.notices[0]?.payload.assignments.map((each: { startsAt: string }) => each.startsAt)).toEqual([
      '2026-12-17T13:00:00.000Z',
    ])
  })

  it('reminds nobody without an active account', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await f.event(TOMORROW)
      await tx.userAccount.update({ where: { id: f.alain.account }, data: { active: false } })
      return { sent: await remind(tx, f), notices: await reminders(tx) }
    })
    expect(o.sent).toBe(0)
    expect(o.notices).toEqual([])
  })

  it('reminds of a part its speaker and its assistant, each in their role', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await partsEvent(tx, f)
      return { f, sent: await remind(tx, f), notices: await reminders(tx) }
    })
    expect(o.sent).toBe(2)
    const roleOf = (account: number) =>
      o.notices
        .find(notice => notice.recipientId === account)
        ?.payload.assignments.map((each: { role: string }) => each.role)
    expect(roleOf(o.f.alain.account)).toEqual(['speaker'])
    expect(roleOf(o.f.julien.account)).toEqual(['reader'])
  })

  // One notice for the evening, its assignments in the order of the day (written here in the reverse order).
  it('lists several assignments of one person in one notice, in the order of the day', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await partsEvent(tx, f, { hour: '19:00' })
      await f.event(TOMORROW)
      return { f, sent: await remind(tx, f), notices: await reminders(tx) }
    })
    expect(o.sent).toBe(2)
    const alain = o.notices.find(notice => notice.recipientId === o.f.alain.account)
    expect(alain?.payload.assignments.map((each: { assignmentName: string }) => each.assignmentName)).toEqual([
      'Conducteur',
      'Lecture',
    ])
  })

  it('reminds of an event of the whole day', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await partsEvent(tx, f, { allDay: true })
      return { f, sent: await remind(tx, f), notices: await reminders(tx) }
    })
    expect(o.sent).toBe(2)
    expect(o.notices[0]?.payload.assignments[0]).toMatchObject({ allDay: true })
  })

  // Told today means an `assigned` notice sent or waiting, written since the day began: not one cancelled, nor
  // yesterday's.
  it('counts as told only a notice sent or waiting, written today', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const event = await f.event(TOMORROW)
      const told = async (status: string, createdAt?: Date) => {
        await tx.notificationEvent.deleteMany({})
        await waitingAssigned(tx, congregationId, { type: 'Item', id: event.item }, f.alain.account)
        await tx.notificationEvent.updateMany({ data: { status, ...(createdAt != null && { createdAt }) } })
        const sent = await remind(tx, f)
        await tx.notificationEvent.deleteMany({})
        return sent
      }
      return {
        sent: await told('sent'),
        cancelled: await told('cancelled'),
        yesterday: await told('sent', new Date('2026-12-15T21:00:00Z')),
        // 00:30 in Paris is today, though still yesterday in UTC: the day is the congregation's.
        afterMidnight: await told('sent', new Date('2026-12-15T23:30:00Z')),
      }
    })
    expect(o).toEqual({ sent: 0, cancelled: 1, yesterday: 1, afterMidnight: 0 })
  })

  // Once sent, or failed, the evening's reminder stays given: the bell and the push may have gone.
  it('reminds nobody twice, whatever became of the first reminder', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await f.event(TOMORROW)
      const first = await remind(tx, f)
      await tx.notificationEvent.updateMany({ data: { status: 'sent' } })
      const afterSent = await remind(tx, f, new Date('2026-12-16T19:00:00Z'))
      await tx.notificationEvent.updateMany({ data: { status: 'failed' } })
      const afterFailed = await remind(tx, f, new Date('2026-12-16T20:00:00Z'))
      return { first, afterSent, afterFailed }
    })
    expect(o).toEqual({ first: 1, afterSent: 0, afterFailed: 0 })
  })

  // One person's reminder that fails is counted and undone alone: the next person's is written, and the link read
  // afresh for them (a resolver shared by the run would keep the first failure).
  it('counts a reminder that fails, and goes on with the next person', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await f.event(TOMORROW)
      await f.event(TOMORROW, { hour: '14:00', assignee: f.julien.member, rule: await otherRule(tx, f) })
      let failures = 1
      const settings = tx.boardDynamicDocumentSettings
      const failingOnce = new Proxy(settings, {
        get(target, key, receiver) {
          if (key !== 'findMany') return Reflect.get(target, key, receiver)
          return (...args: Parameters<typeof settings.findMany>) =>
            failures-- > 0 ? Promise.reject(new Error('board unreadable')) : settings.findMany(...args)
        },
      })
      const db = new Proxy(tx, {
        get(target, key, receiver) {
          return key === 'boardDynamicDocumentSettings' ? failingOnce : Reflect.get(target, key, receiver)
        },
      })
      const run = await remindTomorrowsAssignments(db, { congregationId, timeZone: PARIS, now: EVENING })
      return { f, run, notices: await reminders(tx) }
    })
    expect(o.run).toEqual({ sent: 1, failed: 1 })
    expect(o.notices.map(notice => notice.recipientId)).toEqual([o.f.julien.account])
  })

  // Two runs of one evening at once (an old worker and a new one) wait for each other.
  it('holds the congregation’s evening while it reminds', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await remind(tx, f)
      const free = await testDb.$queryRaw<{ taken: boolean }[]>`
        SELECT pg_try_advisory_lock(1000008, ${congregationId}::int) AS taken`
      if (free[0]?.taken) await testDb.$queryRaw`SELECT pg_advisory_unlock(1000008, ${congregationId}::int)`
      return free[0]?.taken
    })
    expect(o).toBe(false)
  })
})

// A reminder queued before its schedule was withdrawn: the withdrawal takes it back, and the next run's pass sends nothing.
describe('a withdrawn schedule’s reminders', () => {
  it('cancels the reminder waiting for a withdrawn schedule, so nobody is told of it', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const event = await f.event(TOMORROW)
      const queued = await remind(tx, f)
      const withdrawn = await unpublishSchedule(tx, event.schedule, congregationId, f.actorId)
      return { queued, withdrawn: withdrawn?.changed, pending: await reminders(tx) }
    })
    expect(o).toEqual({ queued: 1, withdrawn: true, pending: [] })
  })

  it('keeps the reminder of the assignments still published, without the withdrawn ones', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const withdrawn = await f.event(TOMORROW)
      const kept = await f.event(TOMORROW, { hour: '14:00', rule: await otherRule(tx, f) })
      await remind(tx, f)
      await unpublishSchedule(tx, withdrawn.schedule, congregationId, f.actorId)
      return { f, kept: kept.id, pending: await reminders(tx) }
    })
    const alain = o.pending.filter(notice => notice.recipientId === o.f.alain.account)
    expect(alain).toHaveLength(1)
    expect(alain[0]?.payload.assignments).toMatchObject([{ eventId: o.kept }])
    expect(o.pending.filter(notice => notice.recipientId === o.f.julien.account)).toEqual([])
  })

  it('cancels a group duty reminder waiting for a withdrawn schedule, for its overseer and assistant alike', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const duty = await f.event(TOMORROW)
      const group = await tx.publisherGroup.create({
        data: { name: 'Nord', adress: '', responsibleId: f.alain.member, deputyId: f.julien.member, congregationId },
      })
      await tx.item.update({ where: { id: duty.item }, data: { assigneeId: null, assigneeGroupId: group.id } })
      const queued = await remind(tx, f)
      await unpublishSchedule(tx, duty.schedule, congregationId, f.actorId)
      return { queued, pending: await noticesOf(tx) }
    })
    expect(o.queued).toBe(2)
    expect(o.pending.filter(notice => notice.type === 'programme.group-duty.reminder')).toEqual([])
  })
})
