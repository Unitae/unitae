import { afterAll, describe, expect, it } from 'vitest'
import {
  inCongregation as inOwnCongregation,
  NOW,
  type Stoppable,
  stoppable,
  stoppableDb,
  type Tx,
  waitingAssigned,
} from '~/tests/fixtures/stoppable-repetition'

// Whose assignments are cancelled with events that go (D67): those told of them, in a published schedule, of an event to
// come. Under the runtime role, rolled back.

const testDb = stoppableDb()
const { accountsOf, cancelledAssignments } = await import('./cancelled-assignments.queries')

afterAll(async () => {
  await testDb.$disconnect()
})

const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)
const told = async (tx: Tx, f: Stoppable, events: { id: number }[], own = {}) =>
  (
    await cancelledAssignments(
      tx,
      events.map(event => event.id),
      { congregationId: f.congregationId, now: NOW, own: () => own },
    )
  ).map(each => [each.event.id, each.target.memberId, each.target.assignmentName])

const published = (tx: Tx, f: Stoppable, schedule: number) =>
  tx.auditLog.create({
    data: {
      action: 'schedule.published',
      entityType: 'Schedule',
      entityId: schedule,
      congregationId: f.congregationId,
      actorId: f.actorId,
    },
  })

describe('cancelledAssignments', () => {
  it('gives the people of published schedules of events to come, but those the repetition names', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const past = await f.event('2026-11-25')
      const own = await f.event('2026-12-09')
      const other = await f.event('2026-12-16', { assignee: f.julien.member })
      const draft = await f.event('2026-12-23', { status: 'draft' })
      const events = [past, own, other, draft]
      return {
        f,
        own,
        other,
        all: await told(tx, f, events),
        named: await told(tx, f, events, { [f.conductor]: f.alain.member }),
        none: await told(tx, f, []),
      }
    })
    const julien = [o.other.id, o.f.julien.member, 'Conducteur']
    expect(o.all).toEqual([[o.own.id, o.f.alain.member, 'Conducteur'], julien])
    expect(o.named).toEqual([julien])
    expect(o.none).toEqual([])
  })

  // Published, withdrawn and published again: they may have been told the first time (deleteSchedule’s rule).
  it('leaves out one whose first notice still waits, not one published before', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const once = await f.event('2026-12-09')
      const twice = await f.event('2026-12-16')
      await published(tx, f, once.schedule)
      await published(tx, f, twice.schedule)
      await published(tx, f, twice.schedule)
      for (const event of [once, twice]) {
        await waitingAssigned(tx, congregationId, { type: 'Item', id: event.item }, f.alain.account)
      }
      return { twice, told: await told(tx, f, [once, twice]) }
    })
    expect(o.told.map(([event]) => event)).toEqual([o.twice.id])
  })
})

describe('accountsOf', () => {
  it('gives each person’s active account, and none to who has none', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await tx.userAccount.update({ where: { id: f.julien.account }, data: { active: false } })
      const silent = await tx.member.create({ data: { firstname: 'A', lastname: 'SANS COMPTE', congregationId } })
      return { f, accounts: await accountsOf(tx, [f.alain.member, f.julien.member, silent.id], congregationId) }
    })
    expect([...o.accounts]).toEqual([[o.f.alain.member, o.f.alain.account]])
  })
})
