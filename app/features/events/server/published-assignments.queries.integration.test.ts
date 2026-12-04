import { afterAll, describe, expect, it } from 'vitest'
import { inCongregation, NOW, PARIS, stoppable, stoppableDb } from '~/tests/fixtures/stoppable-repetition'
import { assignmentsOfEvents, type PublishedSchedule, publishedSchedules } from './published-assignments.queries'
import { extendRecurringEvents } from './recurring-events.server'

// Who a publication tells, read from the events (user, 2026-12-04): by hand or by the recurring-events job alike.

const testDb = stoppableDb()

afterAll(async () => {
  await testDb.$disconnect()
})

describe('assignmentsOfEvents', () => {
  it('reads every assignment with whether its schedule is published', async () => {
    const o = await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const published = await f.event('2026-12-09')
      const draft = await f.event('2026-12-16', { status: 'draft', assignee: f.julien.member })
      const read = await assignmentsOfEvents(tx as never, [draft.id, published.id], congregationId)
      return { f, read: read.map(each => [each.event.id, each.target.memberId, each.published]), published, draft }
    })
    expect(o.read).toEqual([
      [o.published.id, o.f.alain.member, true],
      [o.draft.id, o.f.julien.member, false],
    ])
  })
})

describe('publishedSchedules', () => {
  it('answers those still published, with their event, repetition and people', async () => {
    const o = await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const later = await f.event('2026-12-16')
      const first = await f.event('2026-12-09')
      const draft = await f.event('2026-12-23', { status: 'draft' })
      const ids = [later.schedule, first.schedule, draft.schedule]
      return { f, read: await publishedSchedules(tx as never, ids, congregationId), first, later }
    })
    expect(o.read.map(each => [each.event.id, each.ruleId, each.targets.map(target => target.memberId)])).toEqual([
      [o.first.id, o.f.rule, [o.f.alain.member]],
      [o.later.id, o.f.rule, [o.f.alain.member]],
    ])
  })
})

describe('the recurring-events job', () => {
  it('answers the schedules it published as it gave them, and writes no notice itself', async () => {
    const o = await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, { generatedUntil: '2026-12-05', validFrom: '2026-12-07' })
      await tx.eventTemplate.update({ where: { id: f.kind }, data: { generatedUntil: '2026-12-05' } })
      const published: PublishedSchedule[] = []
      const created = await extendRecurringEvents(tx as never, {
        congregationId,
        timeZone: PARIS,
        now: NOW,
        onPublished: schedules => published.push(...schedules),
      })
      return { f, created, published, notices: await tx.notificationEvent.count() }
    })
    expect(o.created).toBeGreaterThan(5)
    expect(o.published).toHaveLength(o.created)
    expect(new Set(o.published.flatMap(each => each.targets.map(target => target.memberId)))).toEqual(
      new Set([o.f.alain.member]),
    )
    expect(new Set(o.published.map(each => each.ruleId))).toEqual(new Set([o.f.rule]))
    expect(o.notices).toBe(0)
  })

  it('answers nothing of a schedule it leaves a draft', async () => {
    const published = await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, { generatedUntil: '2026-12-05', validFrom: '2026-12-07' })
      await tx.eventTemplate.update({ where: { id: f.kind }, data: { generatedUntil: '2026-12-05' } })
      await tx.recurrenceRule.update({ where: { id: f.rule }, data: { assignees: {} } })
      const told: PublishedSchedule[] = []
      await extendRecurringEvents(tx as never, {
        congregationId,
        timeZone: PARIS,
        now: NOW,
        onPublished: schedules => told.push(...schedules),
      })
      return told
    })
    expect(published).toEqual([])
  })
})
