import { afterAll, describe, expect, it } from 'vitest'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import {
  inCongregation as inOwnCongregation,
  noticesOf,
  PARIS,
  type Stoppable,
  stoppable,
  stoppableDb,
  type Tx,
} from '~/tests/fixtures/stoppable-repetition'

// The morning's reminder of a territory due back a week later: who gets one, once, and what it carries. Under the
// runtime role, rolled back.

const testDb = stoppableDb()
const { remindTerritoriesDue } = await import('./territory-reminders.server')

afterAll(async () => {
  await testDb.$disconnect()
})

/** Wednesday 16 December 2026, 09:00 in Paris: a week before Wednesday 23. */
const MORNING = new Date('2026-12-16T08:00:00Z')
const DUE = '2026-12-23'

const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)
const remind = async (tx: Tx, f: Stoppable, now = MORNING) => {
  const run = await remindTerritoriesDue(tx, { congregationId: f.congregationId, timeZone: PARIS, now })
  expect(run.failed).toBe(0)
  return run.sent
}

let seq = 0
/** A territory given to `publisherId`, due back on `due` (the hour a loan's due date carries: local midnight). */
const loan = async (
  tx: Tx,
  f: Stoppable,
  publisherId: number,
  due = DUE,
  extra: { startDate?: Date; endDate?: Date; pausedAt?: Date } = {},
) => {
  const territory = await tx.territory.create({ data: { number: `T${++seq}`, congregationId: f.congregationId } })
  const attribution = await tx.attribution.create({
    data: {
      publisherId,
      territoryId: territory.id,
      startDate: extra.startDate ?? new Date('2026-09-01T00:00:00Z'),
      lateDate: combineLocalDateTime(due, '00:00', PARIS),
      endDate: extra.endDate,
      pausedAt: extra.pausedAt,
      congregationId: f.congregationId,
    },
  })
  return { territory, attribution }
}

describe('remindTerritoriesDue', () => {
  it('reminds a holder a week before the due day, once', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const { territory } = await loan(tx, f, f.alain.member)
      const sent = await remind(tx, f)
      const again = await remind(tx, f, new Date('2026-12-16T15:00:00Z'))
      return { f, territory, sent, again, notices: await noticesOf(tx) }
    })
    expect({ sent: o.sent, again: o.again }).toEqual({ sent: 1, again: 0 })
    expect(o.notices).toEqual([
      {
        type: 'territory.attribution.reminder',
        recipientId: o.f.alain.account,
        payload: {
          timeZone: PARIS,
          dueDay: DUE,
          territories: [{ territoryId: o.territory.id, number: o.territory.number }],
          link: `/me/territories/${o.territory.id}`,
        },
      },
    ])
  })

  it('reminds nobody before 09:00, nor of a territory due another day', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await loan(tx, f, f.alain.member)
      await loan(tx, f, f.julien.member, '2026-12-24')
      const early = await remind(tx, f, new Date('2026-12-16T07:59:00Z'))
      return { early, sent: await remind(tx, f), notices: await noticesOf(tx) }
    })
    expect(o.early).toBe(0)
    expect(o.sent).toBe(1)
  })

  it('lists a holder’s territories due the same day in one notice', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await loan(tx, f, f.alain.member)
      await loan(tx, f, f.alain.member)
      return { sent: await remind(tx, f), notices: await noticesOf(tx) }
    })
    expect(o.sent).toBe(1)
    expect(o.notices[0]?.payload.territories).toHaveLength(2)
    expect(o.notices[0]?.payload.link).toBe('/me/territories')
  })

  // Paused, its due day moves when it resumes; returned, there is nothing to return; given today, they just got it.
  it('leaves out a territory paused, returned or given today', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await loan(tx, f, f.alain.member, DUE, { pausedAt: new Date('2026-12-10T10:00:00Z') })
      await loan(tx, f, f.alain.member, DUE, { endDate: new Date('2026-12-15T10:00:00Z') })
      await loan(tx, f, f.julien.member, DUE, { startDate: new Date('2026-12-16T07:30:00Z') })
      return { sent: await remind(tx, f) }
    })
    expect(o.sent).toBe(0)
  })

  // Given more time, the holder is reminded again a week before the new day.
  it('reminds again of a due day moved since', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const { attribution } = await loan(tx, f, f.alain.member)
      const first = await remind(tx, f)
      await tx.attribution.update({
        where: { id: attribution.id },
        data: { lateDate: combineLocalDateTime('2026-12-30', '00:00', PARIS) },
      })
      const later = await remind(tx, f, new Date('2026-12-23T08:00:00Z'))
      return { first, later }
    })
    expect(o).toEqual({ first: 1, later: 1 })
  })

  it('reminds nobody without an active account', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const member = await tx.member.create({ data: { firstname: 'B', lastname: 'Sans compte', congregationId } })
      await loan(tx, f, member.id)
      return { sent: await remind(tx, f) }
    })
    expect(o.sent).toBe(0)
  })
})
