import { afterAll, describe, expect, it } from 'vitest'
import { parseLocalDate } from '~/shared/utils/date.server'
import {
  inCongregation as inOwnCongregation,
  noticesOf,
  PARIS,
  type Stoppable,
  stoppable,
  stoppableDb,
  type Tx,
} from '~/tests/fixtures/stoppable-repetition'
import { kindIdOf } from '~/tests/helpers/territory-kinds'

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
/** A territory given to `publisherId`, due back on `due`, written as the app writes it: at the server's midnight. */
const loan = async (
  tx: Tx,
  f: Stoppable,
  publisherId: number,
  due = DUE,
  extra: { startDate?: Date; endDate?: Date; pausedAt?: Date } = {},
) => {
  const territory = await tx.territory.create({
    data: { kindId: await kindIdOf(tx, f.congregationId), number: `T${++seq}`, congregationId: f.congregationId },
  })
  const attribution = await tx.attribution.create({
    data: {
      publisherId,
      territoryId: territory.id,
      startDate: extra.startDate ?? new Date('2026-09-01T00:00:00Z'),
      lateDate: parseLocalDate(due),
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

  // A loan's start is written as the day entered, at the server's midnight: in a zone behind UTC, one given this
  // morning is still today's, not an older one to remind of.
  it('leaves out a territory given today in a zone behind UTC', async () => {
    const MONTREAL = 'America/Montreal'
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await loan(tx, f, f.alain.member, DUE, { startDate: parseLocalDate('2026-12-16') })
      const run = await remindTerritoriesDue(tx, {
        congregationId,
        timeZone: MONTREAL,
        now: new Date('2026-12-16T16:00:00Z'),
      })
      return run.sent
    })
    expect(o).toBe(0)
  })

  // Given more time, the holder is reminded again a week before the new day.
  it('reminds again of a due day moved since', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const { attribution } = await loan(tx, f, f.alain.member)
      const first = await remind(tx, f)
      await tx.attribution.update({
        where: { id: attribution.id },
        data: { lateDate: parseLocalDate('2026-12-30') },
      })
      const later = await remind(tx, f, new Date('2026-12-23T08:00:00Z'))
      return { first, later }
    })
    expect(o).toEqual({ first: 1, later: 1 })
  })

  // As loans are written: due at the server's midnight, or at a later hour of that day once resumed after a pause.
  it('reads the due day as it was entered, whatever the hour it is written at', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await loan(tx, f, f.alain.member)
      const j = await loan(tx, f, f.julien.member)
      await tx.attribution.update({
        where: { id: j.attribution.id },
        data: { lateDate: new Date(parseLocalDate(DUE).getTime() + 22.5 * 60 * 60 * 1000) },
      })
      return { sent: await remind(tx, f), notices: await noticesOf(tx) }
    })
    expect(o.sent).toBe(2)
    expect(o.notices.map(notice => notice.payload.dueDay)).toEqual([DUE, DUE])
  })

  // Far west of any server, the day entered at the server's midnight is still the day before: it stays the day entered.
  it('reminds of the day entered in a zone far behind the server', async () => {
    const HONOLULU = 'Pacific/Honolulu'
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await loan(tx, f, f.alain.member)
      // Wednesday 16 December, 09:30 in Honolulu.
      const run = await remindTerritoriesDue(tx, {
        congregationId,
        timeZone: HONOLULU,
        now: new Date('2026-12-16T19:30:00Z'),
      })
      return { sent: run.sent, notices: await noticesOf(tx) }
    })
    expect(o.sent).toBe(1)
    expect(o.notices[0]?.payload.dueDay).toBe(DUE)
  })

  it('reminds each holder of their own territories only', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const a = await loan(tx, f, f.alain.member)
      const j = await loan(tx, f, f.julien.member)
      await remind(tx, f)
      return { f, a, j, notices: await noticesOf(tx) }
    })
    const of = (account: number) =>
      o.notices
        .filter(n => n.recipientId === account)
        .map(n => n.payload.territories.map((t: { number: string }) => t.number))
    expect(of(o.f.alain.account)).toEqual([[o.a.territory.number]])
    expect(of(o.f.julien.account)).toEqual([[o.j.territory.number]])
  })

  // Its due day moved closer than a week since, or missed by a worker down that morning: reminded the next morning.
  it('reminds of a territory due within the week it was not reminded of', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const { attribution } = await loan(tx, f, f.alain.member, '2026-12-30')
      const before = await remind(tx, f)
      await tx.attribution.update({
        where: { id: attribution.id },
        data: { lateDate: parseLocalDate('2026-12-19') },
      })
      const after = await remind(tx, f, new Date('2026-12-16T10:00:00Z'))
      return { before, after, notices: await noticesOf(tx) }
    })
    expect({ before: o.before, after: o.after }).toEqual({ before: 0, after: 1 })
    expect(o.notices[0]?.payload.dueDay).toBe('2026-12-19')
  })

  // Reminded already of that day, a holder is told again only of a territory that joined it since, with the others.
  it('reminds again of a day a new territory joined, listing them all', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await loan(tx, f, f.alain.member)
      const first = await remind(tx, f)
      await tx.notificationEvent.updateMany({ data: { status: 'sent' } })
      await loan(tx, f, f.alain.member)
      const second = await remind(tx, f, new Date('2026-12-16T10:00:00Z'))
      const third = await remind(tx, f, new Date('2026-12-16T11:00:00Z'))
      return { first, second, third, notices: await noticesOf(tx) }
    })
    expect({ first: o.first, second: o.second, third: o.third }).toEqual({ first: 1, second: 1, third: 0 })
    expect(o.notices.at(-1)?.payload.territories).toHaveLength(2)
  })

  // A loan for less than a week is not reminded of: its holder just got it.
  it('leaves out a territory given less than a week before its due day', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      await loan(tx, f, f.alain.member, '2026-12-20', { startDate: parseLocalDate('2026-12-14') })
      await loan(tx, f, f.julien.member, '2026-12-20', { startDate: parseLocalDate('2026-12-12') })
      return { f, sent: await remind(tx, f), notices: await noticesOf(tx) }
    })
    expect(o.sent).toBe(1)
    expect(o.notices.map(notice => notice.recipientId)).toEqual([o.f.julien.account])
  })

  // A campaign that returns its territories on its own takes them back the day after its last day: a loan due then
  // has nothing to return. One due before that day (its due day edited, or the option turned on while it ran) is
  // still reminded, as are a regular loan and one of a campaign returned by hand.
  it('leaves out a territory a campaign returns on its own by its due day', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const other = await tx.member.create({ data: { firstname: 'C', lastname: 'Autre', congregationId } })
      const otherAccount = await tx.userAccount.create({
        data: { email: `other-${++seq}@test.invalid`, password: 'x', memberId: other.id, congregationId },
      })
      const campaign = (endCloseCampaign: boolean, lastDay: string) =>
        tx.campaign.create({
          data: {
            name: `C${++seq}`,
            startDate: parseLocalDate('2026-09-01'),
            endDate: parseLocalDate(lastDay),
            endCloseCampaign,
            congregationId,
          },
        })
      const inCampaign = async (holder: number, campaignId: number) => {
        const { attribution } = await loan(tx, f, holder)
        // As a campaign loan is written: due the day after its last day, at the server's midnight.
        await tx.attribution.update({
          where: { id: attribution.id },
          data: { campaignId, lateDate: parseLocalDate(DUE) },
        })
      }
      await inCampaign(f.alain.member, (await campaign(true, '2026-12-22')).id)
      await inCampaign(f.julien.member, (await campaign(false, '2026-12-22')).id)
      // Due on the 23rd, though its campaign returns it only after the 30th.
      await inCampaign(other.id, (await campaign(true, '2026-12-30')).id)
      const regular = await tx.member.create({ data: { firstname: 'D', lastname: 'Régulier', congregationId } })
      const regularAccount = await tx.userAccount.create({
        data: { email: `regular-${++seq}@test.invalid`, password: 'x', memberId: regular.id, congregationId },
      })
      await loan(tx, f, regular.id)
      return { f, otherAccount, regularAccount, sent: await remind(tx, f), notices: await noticesOf(tx) }
    })
    expect(o.notices.map(notice => notice.recipientId).sort()).toEqual(
      [o.f.julien.account, o.otherAccount.id, o.regularAccount.id].sort(),
    )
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
