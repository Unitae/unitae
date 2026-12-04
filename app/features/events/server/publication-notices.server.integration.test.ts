import { afterAll, describe, expect, it } from 'vitest'
import { inCongregation, NOW, PARIS, stoppable, stoppableDb, type Tx } from '~/tests/fixtures/stoppable-repetition'
import { tellPublishedByJob } from './publication-notices.server'
import type { PublishedSchedule } from './published-assignments.queries'
import { extendRecurringEvents } from './recurring-events.server'

// What the recurring-events job publishes is told by the notice of a publication by hand, one per assignment, those of one
// night leaving together (user, 2026-12-04). tellChangedHands: change-repetition.server.integration.test.ts. Rolled back.

const testDb = stoppableDb()

afterAll(async () => {
  await testDb.$disconnect()
})

const WEEKS = { generatedUntil: '2026-12-05', validFrom: '2026-12-07' }

/** The job's run, as its handler does it. */
async function run(tx: Tx, congregationId: number) {
  const published: PublishedSchedule[] = []
  const created = await extendRecurringEvents(tx as never, {
    congregationId,
    timeZone: PARIS,
    now: NOW,
    onPublished: schedules => published.push(...schedules),
  })
  await tellPublishedByJob(tx as never, published, { congregationId, timeZone: PARIS })
  return created
}

const notices = async (tx: Tx) =>
  (await tx.notificationEvent.findMany({ where: { status: 'pending' }, orderBy: { id: 'asc' } })).map(notice => ({
    ...notice,
    payload: JSON.parse(String(notice.payload)) as Record<string, unknown>,
  }))

describe('tellPublishedByJob', () => {
  it('writes one notice per assignment, as a publication does, nobody’s doing, all leaving together', async () => {
    const o = await inCongregation(testDb, async (tx, congregationId) => {
      await tx.congregation.update({ where: { id: congregationId }, data: { locale: 'fr' } })
      const f = await stoppable(tx, congregationId, WEEKS)
      await tx.eventTemplate.update({ where: { id: f.kind }, data: { generatedUntil: '2026-12-05' } })
      const created = await run(tx, congregationId)
      return { f, created, notices: await notices(tx) }
    })
    expect(o.created).toBeGreaterThan(5)
    expect(o.notices).toHaveLength(o.created)
    for (const notice of o.notices) {
      expect(notice).toMatchObject({
        type: 'programme.assignment.assigned',
        entityType: 'Item',
        recipientId: o.f.alain.account,
        actorId: null,
        payload: { batch: 'recurring-events', assignmentName: 'Conducteur', eventName: 'Prédication' },
      })
    }
    expect(o.notices[0]?.payload.eventDate).toBe('mercredi 9 décembre')
    expect(new Set(o.notices.map(notice => notice.debounceUntil?.getTime())).size).toBe(1)
  })

  it('puts a person’s several repetitions in the same batch: one e-mail a night', async () => {
    const o = await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, WEEKS)
      await tx.eventTemplate.update({ where: { id: f.kind }, data: { generatedUntil: '2026-12-05' } })
      await tx.recurrenceRule.create({
        data: {
          eventKindId: f.kind,
          weekDay: 5,
          startTime: '14:00',
          endTime: '15:00',
          ...WEEKS,
          assignees: { [f.conductor]: f.alain.member },
          congregationId,
        },
      })
      await run(tx, congregationId)
      const sent = await notices(tx)
      return {
        batches: new Set(sent.map(notice => notice.payload.batch)),
        leaving: new Set(sent.map(notice => notice.debounceUntil?.getTime())),
        days: new Set(sent.map(notice => String(notice.payload.eventDate).split(' ')[0])),
      }
    })
    expect(o.batches).toEqual(new Set(['recurring-events']))
    expect(o.leaving.size).toBe(1)
    expect(o.days.size).toBe(2)
  })

  it('tells nobody again on its next run, and nobody of a schedule left a draft', async () => {
    const o = await inCongregation(testDb, async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId, WEEKS)
      await tx.eventTemplate.update({ where: { id: f.kind }, data: { generatedUntil: '2026-12-05' } })
      await run(tx, congregationId)
      const first = (await notices(tx)).length
      await run(tx, congregationId)
      const again = (await notices(tx)).length
      await tx.recurrenceRule.create({
        data: { eventKindId: f.kind, weekDay: 5, startTime: '14:00', endTime: '15:00', ...WEEKS, congregationId },
      })
      const created = await run(tx, congregationId)
      return { same: first === again, created, after: (await notices(tx)).length - again }
    })
    expect(o.same).toBe(true)
    expect(o.created).toBeGreaterThan(0)
    expect(o.after).toBe(0)
  })
})
