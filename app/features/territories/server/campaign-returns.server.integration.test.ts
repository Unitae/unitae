import { afterAll, describe, expect, it } from 'vitest'
import {
  inCongregation as inOwnCongregation,
  noticesOf,
  stoppable,
  stoppableDb,
  type Tx,
} from '~/tests/fixtures/stoppable-repetition'
import { kindIdOf } from '~/tests/helpers/territory-kinds'

// The notice to each holder whose territories a campaign took back at its end. Under the runtime role, rolled back.

const testDb = stoppableDb()
const { tellCampaignReturns } = await import('./campaign-returns.server')
const { endCampaign } = await import('./campaign-lifecycle.workflow')
const { getCampaign } = await import('./campaign.queries')

afterAll(async () => {
  await testDb.$disconnect()
})

const NOW = new Date('2026-12-23T00:05:00Z')
const CAMPAIGN = { id: 7, name: 'Mémorial' }
const inCongregation = <T>(fn: (tx: Tx, congregationId: number) => Promise<T>) => inOwnCongregation(testDb, fn)

describe('tellCampaignReturns', () => {
  it('tells each holder, once, of their territories the campaign took back', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const loans = [
        { publisherId: f.alain.member, territoryId: 1, number: '12' },
        { publisherId: f.julien.member, territoryId: 2, number: '14' },
        { publisherId: f.alain.member, territoryId: 3, number: '15' },
      ]
      const run = await tellCampaignReturns(tx, { congregationId, campaign: CAMPAIGN, loans, now: NOW })
      return { f, run, notices: await noticesOf(tx) }
    })
    expect(o.run).toEqual({ sent: 2, failed: 0 })
    expect(o.notices).toEqual([
      {
        type: 'territory.campaign.returned',
        recipientId: o.f.alain.account,
        payload: {
          campaign: 'Mémorial',
          territories: [
            { territoryId: 1, number: '12' },
            { territoryId: 3, number: '15' },
          ],
          link: '/me/territories',
        },
      },
      {
        type: 'territory.campaign.returned',
        recipientId: o.f.julien.account,
        payload: { campaign: 'Mémorial', territories: [{ territoryId: 2, number: '14' }], link: '/me/territories' },
      },
    ])
  })

  it('tells nobody without an active account, and nothing when none was out', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const member = await tx.member.create({ data: { firstname: 'B', lastname: 'Sans compte', congregationId } })
      const none = await tellCampaignReturns(tx, { congregationId, campaign: CAMPAIGN, loans: [], now: NOW })
      const without = await tellCampaignReturns(tx, {
        congregationId,
        campaign: CAMPAIGN,
        loans: [{ publisherId: member.id, territoryId: 1, number: '12' }],
        now: NOW,
      })
      return { f, none, without, notices: await noticesOf(tx) }
    })
    expect(o.none).toEqual({ sent: 0, failed: 0 })
    expect(o.without).toEqual({ sent: 0, failed: 0 })
    expect(o.notices).toEqual([])
  })

  // When the campaign ends, by its date or by hand: its own territories still out come back, and their holders hear.
  it('is told when a campaign that closes on its own ends, not one closed by hand', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const end = async (endCloseCampaign: boolean, holder: number) => {
        const made = await tx.campaign.create({
          data: {
            name: endCloseCampaign ? 'Mémorial' : 'Assemblée',
            startDate: new Date('2026-12-01T00:00:00Z'),
            endDate: new Date('2026-12-22T00:00:00Z'),
            activatedAt: new Date('2026-12-01T00:00:00Z'),
            endCloseCampaign,
            congregationId,
          },
        })
        const territory = await tx.territory.create({
          data: { kindId: await kindIdOf(tx, congregationId), number: `C${made.id}`, congregationId },
        })
        await tx.attribution.create({
          data: {
            publisherId: holder,
            territoryId: territory.id,
            campaignId: made.id,
            startDate: new Date('2026-12-02T00:00:00Z'),
            lateDate: new Date('2026-12-23T00:00:00Z'),
            congregationId,
          },
        })
        const campaign = await getCampaign(tx, made.id, congregationId)
        if (campaign == null) throw new Error('campaign missing')
        await endCampaign(tx, campaign, congregationId, f.actorId, NOW)
        return territory
      }
      const closing = await end(true, f.alain.member)
      await end(false, f.julien.member)
      return { f, closing, notices: await noticesOf(tx) }
    })
    expect(o.notices).toEqual([
      {
        type: 'territory.campaign.returned',
        recipientId: o.f.alain.account,
        payload: {
          campaign: 'Mémorial',
          territories: [{ territoryId: o.closing.id, number: o.closing.number }],
          link: '/me/territories',
        },
      },
    ])
  })

  // Only that campaign's territories still out: not one already handed back, nor another campaign's.
  it('lists only the territories the end takes back, and tells once however often it is ended', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const campaign = (name: string) =>
        tx.campaign.create({
          data: {
            name,
            startDate: new Date('2026-12-01T00:00:00Z'),
            endDate: new Date('2026-12-22T00:00:00Z'),
            activatedAt: new Date('2026-12-01T00:00:00Z'),
            congregationId,
          },
        })
      const ending = await campaign('Mémorial')
      const other = await campaign('Assemblée')
      const loan = async (campaignId: number, endDate: Date | null = null) => {
        const territory = await tx.territory.create({
          data: {
            kindId: await kindIdOf(tx, congregationId),
            number: `L${campaignId}-${Math.random()}`,
            congregationId,
          },
        })
        await tx.attribution.create({
          data: {
            publisherId: f.alain.member,
            territoryId: territory.id,
            campaignId,
            startDate: new Date('2026-12-02T00:00:00Z'),
            lateDate: new Date('2026-12-23T00:00:00Z'),
            endDate,
            congregationId,
          },
        })
        return territory
      }
      const out = await loan(ending.id)
      await loan(ending.id, new Date('2026-12-10T10:00:00Z'))
      await loan(other.id)
      // Both ends read the campaign before either ended it, as the job and « end now » racing would.
      const stale = await getCampaign(tx, ending.id, congregationId)
      if (stale == null) throw new Error('campaign missing')
      const first = await endCampaign(tx, stale, congregationId, f.actorId, NOW)
      const again = await endCampaign(tx, { ...stale, endedAt: null }, congregationId, f.actorId, NOW)
      return { out, first, again, notices: await noticesOf(tx) }
    })
    expect(o.first.notices).toEqual({ sent: 1, failed: 0 })
    expect(o.again.notices).toEqual({ sent: 0, failed: 0 })
    expect(o.notices.map(notice => notice.payload.territories)).toEqual([
      [{ territoryId: o.out.id, number: o.out.number }],
    ])
  })
})

describe('tellCampaignReturns — a notice the database refuses', () => {
  // The campaign's id is the notice's entity id, an integer column: past its range the write fails on its own, the
  // sweep counts it failed and the campaign's other notices still go.
  it('is counted failed, not sent, and the holders with a valid notice are still told', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await stoppable(tx, congregationId)
      const loans = [
        { publisherId: f.alain.member, territoryId: 1, number: '12' },
        { publisherId: f.julien.member, territoryId: 2, number: '14' },
      ]
      const run = await tellCampaignReturns(tx, {
        congregationId,
        campaign: { id: 2_147_483_648, name: 'Mémorial' },
        loans: loans.slice(0, 1),
        now: NOW,
      })
      const ok = await tellCampaignReturns(tx, {
        congregationId,
        campaign: CAMPAIGN,
        loans: loans.slice(1),
        now: NOW,
      })
      return { run, ok, notices: await noticesOf(tx) }
    })
    expect(o.run).toEqual({ sent: 0, failed: 1 })
    expect(o.ok).toEqual({ sent: 1, failed: 0 })
    expect(o.notices.map(notice => notice.recipientId)).toHaveLength(1)
  })
})
