import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./attribution-pause.aggregate', () => ({
  closeOpenCampaignAttributions: vi.fn(async () => 3),
  resumePausedBy: vi.fn(async () => 2),
  closePausedBy: vi.fn(async () => 1),
}))

const pauseAggregate = await import('./attribution-pause.aggregate')
const { settleEndedCampaignLoans } = await import('./campaign-settlement.workflow')

const NOW = new Date(2026, 6, 1)
const settle = (endCloseCampaign: boolean, endRegularAction: string) =>
  settleEndedCampaignLoans({} as never, { id: 7, endCloseCampaign, endRegularAction } as never, 10, 99, NOW)

describe('settleEndedCampaignLoans', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    [true, 'Resume', { closedCampaign: 3, resumed: 2, closedRegulars: 0 }],
    [false, 'Close', { closedCampaign: 0, resumed: 0, closedRegulars: 1 }],
    [false, 'KeepPaused', { closedCampaign: 0, resumed: 0, closedRegulars: 0 }],
  ])('follows the end options: returns its own loans %s, the ones it paused %s', async (close, action, expected) => {
    expect(await settle(close, action)).toEqual(expected)
    expect(pauseAggregate.closeOpenCampaignAttributions).toHaveBeenCalledTimes(close ? 1 : 0)
    expect(pauseAggregate.resumePausedBy).toHaveBeenCalledTimes(action === 'Resume' ? 1 : 0)
    expect(pauseAggregate.closePausedBy).toHaveBeenCalledTimes(action === 'Close' ? 1 : 0)
  })

  it('settles this campaign only, over every territory', async () => {
    await settle(true, 'Resume')

    const transition = { congregationId: 10, campaignId: 7, territoryIds: null, actorId: 99, now: NOW }
    expect(pauseAggregate.closeOpenCampaignAttributions).toHaveBeenCalledWith({}, transition)
    expect(pauseAggregate.resumePausedBy).toHaveBeenCalledWith({}, transition)
  })
})
