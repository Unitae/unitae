import { afterAll, describe, expect, it } from 'vitest'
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
const remind = (tx: Tx, f: Stoppable, now = EVENING) =>
  remindTomorrowsAssignments(tx, { congregationId: f.congregationId, timeZone: PARIS, now })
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

  // Reminder 2 tells a group's overseer and assistant, with its own choice: not this one.
  it('leaves out a duty a group holds', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const event = await f.event(TOMORROW)
      const group = await tx.publisherGroup.create({
        data: { name: 'Nord', adress: '', responsibleId: f.alain.member, congregationId },
      })
      await tx.item.update({ where: { id: event.item }, data: { assigneeId: null, assigneeGroupId: group.id } })
      return { sent: await remind(tx, f), notices: await reminders(tx) }
    })
    expect(o.sent).toBe(0)
    expect(o.notices).toEqual([])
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
})
